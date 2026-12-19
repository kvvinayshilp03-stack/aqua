import crypto from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import {
  addMessengerMessage,
  deleteMessengerConversation,
  findOrCreateFacebookConversation,
  findOrCreateVisitorConversation,
  getConversationById,
  getConversationByVisitorSession,
  listAllConversations,
  listMessagesForConversation,
  markConversationReadByAdmin,
  markMessagesDeliveredOrReadByWatermark,
  updateConversationStatus,
} from '../db/messengerRepo.ts';
import { type AuthRequest, requireAdmin, requireAuth } from '../middleware/auth.ts';

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

const META_GRAPH_VERSION = 'v21.0';

// Real-time SSE subscriber registries
const adminStreams = new Set<Response>();
const visitorStreams = new Map<string, Set<Response>>();

function broadcastAdminEvent(event: string, payload: unknown): void {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of adminStreams) {
    try {
      res.write(frame);
    } catch {
      adminStreams.delete(res);
    }
  }
}

function broadcastVisitorEvent(sessionId: string, event: string, payload: unknown): void {
  if (!sessionId) return;
  const clients = visitorStreams.get(sessionId);
  if (!clients) return;
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    try {
      res.write(frame);
    } catch {
      clients.delete(res);
    }
  }
}

// Sliding-window in-memory rate limiter
const rateBuckets = new Map<string, number[]>();
function isRateLimited(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const prev = rateBuckets.get(key) ?? [];
  const recent = prev.filter((ts) => now - ts < windowMs);
  if (recent.length >= maxRequests) {
    rateBuckets.set(key, recent);
    return true;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  return false;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyMetaWebhookSignature(rawBody: Buffer | undefined, signatureHeader: string | undefined): boolean {
  const appSecret = process.env.META_APP_SECRET?.trim() || '';
  if (!appSecret || !rawBody || !signatureHeader) return false;
  if (!signatureHeader.startsWith('sha256=')) return false;

  const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  return timingSafeEqualStr(expected, signatureHeader.trim());
}

function isValidSessionId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{12,80}$/.test(id);
}

async function fetchMetaSenderProfile(psid: string): Promise<{ name: string; avatar: string }> {
  const pageToken = process.env.META_PAGE_ACCESS_TOKEN?.trim() || '';
  const fallback = { name: `Messenger User (${psid.slice(-4)})`, avatar: '' };
  if (!pageToken) return fallback;

  try {
    const url = new URL(`https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(psid)}`);
    url.searchParams.set('fields', 'first_name,last_name,profile_pic');
    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${pageToken}` },
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      first_name?: string;
      last_name?: string;
      profile_pic?: string;
    };
    const fullName = [data.first_name, data.last_name].filter(Boolean).join(' ').trim();
    return {
      name: fullName || fallback.name,
      avatar: typeof data.profile_pic === 'string' ? data.profile_pic : '',
    };
  } catch {
    return fallback;
  }
}

async function sendViaMetaGraphApi(
  psid: string,
  text: string,
): Promise<{ ok: true; messageId: string } | { ok: false; statusCode: number; error: string }> {
  const pageToken = process.env.META_PAGE_ACCESS_TOKEN?.trim() || '';
  if (!pageToken) {
    return {
      ok: false,
      statusCode: 503,
      error:
        'Meta Page Access Token is not configured on the server. Set META_PAGE_ACCESS_TOKEN in environment Secrets.',
    };
  }

  try {
    const res = await fetch(`https://graph.facebook.com/${META_GRAPH_VERSION}/me/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${pageToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        recipient: { id: psid },
        messaging_type: 'RESPONSE',
        message: { text },
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      message_id?: string;
      error?: { message?: string };
    };

    if (!res.ok) {
      return {
        ok: false,
        statusCode: 502,
        error: data.error?.message || `Meta Graph API returned HTTP ${res.status}.`,
      };
    }

    return {
      ok: true,
      messageId: data.message_id || `mid_${crypto.randomBytes(6).toString('hex')}`,
    };
  } catch (err) {
    console.error('Meta Graph API request failed:', err);
    return {
      ok: false,
      statusCode: 502,
      error: 'Network error communicating with Meta Graph API.',
    };
  }
}

export function createMessengerRouter(): Router {
  const router = express.Router();

  // Public non-secret Messenger config
  router.get('/config', (_req: Request, res: Response) => {
    const pageId = process.env.META_PAGE_ID?.trim() || '';
    const hasPageToken = Boolean(process.env.META_PAGE_ACCESS_TOKEN?.trim());
    const hasAppSecret = Boolean(process.env.META_APP_SECRET?.trim());
    const hasVerifyToken = Boolean(process.env.META_VERIFY_TOKEN?.trim());

    res.json({
      ok: true,
      pageId,
      pageLink: pageId ? `https://m.me/${encodeURIComponent(pageId)}` : '',
      metaConfigured: hasPageToken && hasAppSecret && hasVerifyToken,
    });
  });

  // Official Meta Webhook Verification (GET)
  router.get('/webhook', (req: Request, res: Response) => {
    const mode = typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : '';
    const token =
      typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : '';
    const challenge =
      typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : '';

    const expectedToken = process.env.META_VERIFY_TOKEN?.trim() || '';
    if (!expectedToken) {
      res.status(503).send('Webhook verify token not configured.');
      return;
    }

    if (mode === 'subscribe' && timingSafeEqualStr(token, expectedToken)) {
      res.status(200).type('text/plain').send(challenge);
      return;
    }

    res.status(403).send('Forbidden');
  });

  // Official Meta Webhook Event Receiver (POST)
  router.post('/webhook', async (req: RawBodyRequest, res: Response) => {
    const sig = req.header('x-hub-signature-256');
    if (!verifyMetaWebhookSignature(req.rawBody, sig)) {
      res.status(403).json({ ok: false, error: 'Invalid webhook signature.' });
      return;
    }

    const body = req.body as {
      object?: string;
      entry?: Array<{
        id?: string;
        messaging?: Array<{
          sender?: { id?: string };
          recipient?: { id?: string };
          timestamp?: number;
          message?: {
            mid?: string;
            text?: string;
            is_echo?: boolean;
            attachments?: Array<{ type?: string }>;
          };
          delivery?: { watermark?: number };
          read?: { watermark?: number };
        }>;
      }>;
    };

    if (body.object !== 'page' || !Array.isArray(body.entry)) {
      res.status(404).send('Not a page event');
      return;
    }

    try {
      for (const entry of body.entry) {
        const events = Array.isArray(entry.messaging) ? entry.messaging : [];
        for (const event of events) {
          const senderId = event.sender?.id;
          if (!senderId) continue;

          if (event.message && !event.message.is_echo) {
            const profile = await fetchMetaSenderProfile(senderId);
            const conv = await findOrCreateFacebookConversation({
              psid: senderId,
              customerName: profile.name,
              customerAvatar: profile.avatar,
            });

            const textContent =
              event.message.text?.trim() ||
              (event.message.attachments?.length
                ? `[Attachment: ${event.message.attachments.map((a) => a.type || 'file').join(', ')}]`
                : '');

            if (textContent) {
              const { message, duplicate } = await addMessengerMessage({
                conversationId: conv.id,
                externalMid: event.message.mid,
                senderType: 'customer',
                senderName: conv.customerName,
                text: textContent,
                deliveryStatus: 'delivered',
                createdAt: event.timestamp ? new Date(event.timestamp) : new Date(),
              });

              if (!duplicate) {
                broadcastAdminEvent('message:created', {
                  conversationId: conv.id,
                  message,
                });
              }
            }
          }

          if (event.delivery?.watermark) {
            const convId = await markMessagesDeliveredOrReadByWatermark({
              psid: senderId,
              watermarkMs: event.delivery.watermark,
              status: 'delivered',
            });
            if (convId) {
              broadcastAdminEvent('message:status', {
                conversationId: convId,
                status: 'delivered',
                watermark: event.delivery.watermark,
              });
            }
          }

          if (event.read?.watermark) {
            const convId = await markMessagesDeliveredOrReadByWatermark({
              psid: senderId,
              watermarkMs: event.read.watermark,
              status: 'read',
            });
            if (convId) {
              broadcastAdminEvent('message:status', {
                conversationId: convId,
                status: 'read',
                watermark: event.read.watermark,
              });
            }
          }
        }
      }

      res.status(200).send('EVENT_RECEIVED');
    } catch (err) {
      console.error('Webhook processing error:', err);
      res.status(500).send('Webhook processing error');
    }
  });

  // Website Visitor Endpoints
  router.get('/visitor/history', async (req: Request, res: Response) => {
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim() : '';
    if (!isValidSessionId(sessionId)) {
      res.status(400).json({ ok: false, error: 'Valid sessionId is required.' });
      return;
    }

    try {
      const conv = await getConversationByVisitorSession(sessionId);
      if (!conv) {
        res.json({ ok: true, conversation: null, messages: [] });
        return;
      }
      const messages = await listMessagesForConversation(conv.id);
      res.json({ ok: true, conversation: conv, messages });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load chat history.';
      res.status(500).json({ ok: false, error: msg });
    }
  });

  router.post('/visitor/send', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    const body = req.body as Record<string, unknown>;
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const customerName =
      typeof body.customerName === 'string' && body.customerName.trim().length >= 2
        ? body.customerName.trim().slice(0, 80)
        : 'Website Visitor';
    const text = typeof body.text === 'string' ? body.text.trim() : '';

    if (!isValidSessionId(sessionId)) {
      res.status(400).json({ ok: false, error: 'Valid sessionId is required.' });
      return;
    }
    if (!text || text.length > 2000) {
      res.status(400).json({ ok: false, error: 'Message must be 1 to 2000 characters.' });
      return;
    }
    if (isRateLimited(`visitor:${ip}:${sessionId}`, 20, 60_000)) {
      res.status(429).json({ ok: false, error: 'Too many messages sent. Please wait a moment.' });
      return;
    }

    try {
      const conv = await findOrCreateVisitorConversation({
        visitorSessionId: sessionId,
        customerName,
      });

      const { message } = await addMessengerMessage({
        conversationId: conv.id,
        senderType: 'customer',
        senderName: conv.customerName,
        text,
        deliveryStatus: 'delivered',
      });

      broadcastAdminEvent('message:created', {
        conversationId: conv.id,
        conversation: conv,
        message,
      });
      broadcastVisitorEvent(sessionId, 'message:created', {
        conversationId: conv.id,
        message,
      });

      res.json({ ok: true, conversation: conv, message });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to send message.';
      res.status(500).json({ ok: false, error: msg });
    }
  });

  router.get('/visitor/stream', (req: Request, res: Response) => {
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim() : '';
    if (!isValidSessionId(sessionId)) {
      res.status(400).json({ ok: false, error: 'Valid sessionId is required.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    if (!visitorStreams.has(sessionId)) {
      visitorStreams.set(sessionId, new Set());
    }
    visitorStreams.get(sessionId)!.add(res);

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 25_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      const set = visitorStreams.get(sessionId);
      if (set) {
        set.delete(res);
        if (set.size === 0) visitorStreams.delete(sessionId);
      }
    });
  });

  // Admin Endpoints
  router.get(
    '/admin/conversations',
    requireAuth,
    requireAdmin,
    async (_req: AuthRequest, res: Response) => {
      try {
        const conversations = await listAllConversations();
        res.json({
          ok: true,
          conversations,
          setupStatus: {
            hasPageAccessToken: Boolean(process.env.META_PAGE_ACCESS_TOKEN?.trim()),
            hasAppSecret: Boolean(process.env.META_APP_SECRET?.trim()),
            hasVerifyToken: Boolean(process.env.META_VERIFY_TOKEN?.trim()),
            hasPageId: Boolean(process.env.META_PAGE_ID?.trim()),
            pageId: process.env.META_PAGE_ID?.trim() || '',
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load conversations.';
        res.status(500).json({ ok: false, error: msg });
      }
    },
  );

  router.get(
    '/admin/conversations/:id/messages',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      try {
        const convId = String(req.params.id ?? '');
        const conv = await getConversationById(convId);
        if (!conv) {
          res.status(404).json({ ok: false, error: 'Conversation not found.' });
          return;
        }
        await markConversationReadByAdmin(convId);
        const messages = await listMessagesForConversation(convId);
        res.json({ ok: true, conversation: conv, messages });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load messages.';
        res.status(500).json({ ok: false, error: msg });
      }
    },
  );

  router.post(
    '/admin/reply',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const conversationId =
        typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
      const text = typeof body.text === 'string' ? body.text.trim() : '';

      if (!conversationId || !text || text.length > 2000) {
        res.status(400).json({ ok: false, error: 'Conversation ID and message text are required.' });
        return;
      }

      try {
        const conv = await getConversationById(conversationId);
        if (!conv) {
          res.status(404).json({ ok: false, error: 'Conversation not found.' });
          return;
        }

        const adminName = req.user!.name || req.user!.email || 'Aqua Alert Support';

        if (conv.channel === 'facebook_messenger') {
          const graphResult = await sendViaMetaGraphApi(conv.psid, text);
          if (!graphResult.ok) {
            const failed = await addMessengerMessage({
              conversationId: conv.id,
              senderType: 'admin',
              senderName: adminName,
              text,
              deliveryStatus: 'failed',
              errorMessage: graphResult.error,
            });
            res.status(graphResult.statusCode).json({
              ok: false,
              error: graphResult.error,
              message: failed.message,
            });
            return;
          }

          const { message } = await addMessengerMessage({
            conversationId: conv.id,
            externalMid: graphResult.messageId,
            senderType: 'admin',
            senderName: adminName,
            text,
            deliveryStatus: 'sent',
          });

          broadcastAdminEvent('message:created', { conversationId: conv.id, message });
          res.json({ ok: true, message });
          return;
        }

        const { message } = await addMessengerMessage({
          conversationId: conv.id,
          senderType: 'admin',
          senderName: adminName,
          text,
          deliveryStatus: 'delivered',
        });

        broadcastAdminEvent('message:created', { conversationId: conv.id, message });
        broadcastVisitorEvent(conv.visitorSessionId, 'message:created', {
          conversationId: conv.id,
          message,
        });

        res.json({ ok: true, message });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to send reply.';
        res.status(500).json({ ok: false, error: msg });
      }
    },
  );

  router.patch(
    '/admin/conversations/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      try {
        const convId = String(req.params.id ?? '');
        const rawStatus = (req.body as { status?: string }).status;
        const status =
          rawStatus === 'resolved' || rawStatus === 'archived' ? rawStatus : 'open';
        const updated = await updateConversationStatus(convId, status);
        if (!updated) {
          res.status(404).json({ ok: false, error: 'Conversation not found.' });
          return;
        }
        res.json({ ok: true, conversation: updated });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to update conversation.';
        res.status(500).json({ ok: false, error: msg });
      }
    },
  );

  router.delete(
    '/admin/conversations/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      try {
        const convId = String(req.params.id ?? '');
        const deleted = await deleteMessengerConversation(convId);
        if (!deleted) {
          res.status(404).json({ ok: false, error: 'Conversation not found.' });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to delete conversation.';
        res.status(500).json({ ok: false, error: msg });
      }
    },
  );

  router.get(
    '/admin/stream',
    requireAuth,
    requireAdmin,
    (req: AuthRequest, res: Response) => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

      adminStreams.add(res);
      const keepAlive = setInterval(() => {
        res.write(': ping\n\n');
      }, 25_000);

      req.on('close', () => {
        clearInterval(keepAlive);
        adminStreams.delete(res);
      });
    },
  );

  return router;
}
