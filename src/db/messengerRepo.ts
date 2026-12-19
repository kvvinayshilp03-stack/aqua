import crypto from 'node:crypto';
import { and, asc, desc, eq, lte, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { messengerConversations, messengerMessages } from './schema.ts';

function dbError(label: string, error: unknown): never {
  console.error(`${label}:`, error);
  throw new Error('Messenger database operation failed.', { cause: error });
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export async function findOrCreateFacebookConversation(params: {
  psid: string;
  customerName: string;
  customerAvatar?: string;
}) {
  try {
    const existing = await db
      .select()
      .from(messengerConversations)
      .where(and(eq(messengerConversations.channel, 'facebook_messenger'), eq(messengerConversations.psid, params.psid)))
      .limit(1);

    if (existing[0]) {
      return existing[0];
    }

    const created = await db
      .insert(messengerConversations)
      .values({
        id: makeId('conv'),
        channel: 'facebook_messenger',
        psid: params.psid,
        visitorSessionId: '',
        customerName: params.customerName.slice(0, 100),
        customerAvatar: (params.customerAvatar ?? '').slice(0, 400),
        status: 'open',
        unreadCount: 0,
        lastMessagePreview: '',
        lastMessageAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();

    return created[0];
  } catch (error) {
    dbError('findOrCreateFacebookConversation', error);
  }
}

export async function findOrCreateVisitorConversation(params: {
  visitorSessionId: string;
  customerName: string;
}) {
  try {
    const existing = await db
      .select()
      .from(messengerConversations)
      .where(
        and(
          eq(messengerConversations.channel, 'website_widget'),
          eq(messengerConversations.visitorSessionId, params.visitorSessionId),
        ),
      )
      .limit(1);

    if (existing[0]) {
      if (params.customerName && params.customerName !== existing[0].customerName) {
        const updated = await db
          .update(messengerConversations)
          .set({ customerName: params.customerName.slice(0, 100), updatedAt: new Date() })
          .where(eq(messengerConversations.id, existing[0].id))
          .returning();
        return updated[0] ?? existing[0];
      }
      return existing[0];
    }

    const created = await db
      .insert(messengerConversations)
      .values({
        id: makeId('conv'),
        channel: 'website_widget',
        psid: '',
        visitorSessionId: params.visitorSessionId,
        customerName: params.customerName.slice(0, 100) || 'Website Visitor',
        customerAvatar: '',
        status: 'open',
        unreadCount: 0,
        lastMessagePreview: '',
        lastMessageAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();

    return created[0];
  } catch (error) {
    dbError('findOrCreateVisitorConversation', error);
  }
}

export async function getConversationById(id: string) {
  try {
    const rows = await db
      .select()
      .from(messengerConversations)
      .where(eq(messengerConversations.id, id))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    dbError('getConversationById', error);
  }
}

export async function getConversationByVisitorSession(visitorSessionId: string) {
  try {
    const rows = await db
      .select()
      .from(messengerConversations)
      .where(
        and(
          eq(messengerConversations.channel, 'website_widget'),
          eq(messengerConversations.visitorSessionId, visitorSessionId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    dbError('getConversationByVisitorSession', error);
  }
}

export async function addMessengerMessage(params: {
  conversationId: string;
  externalMid?: string;
  senderType: 'customer' | 'admin';
  senderName: string;
  text: string;
  deliveryStatus: 'sending' | 'sent' | 'delivered' | 'read' | 'failed';
  errorMessage?: string;
  createdAt?: Date;
}) {
  try {
    if (params.externalMid) {
      const existing = await db
        .select()
        .from(messengerMessages)
        .where(eq(messengerMessages.externalMid, params.externalMid))
        .limit(1);
      if (existing[0]) {
        return { message: existing[0], duplicate: true };
      }
    }

    const msgTime = params.createdAt ?? new Date();
    const inserted = await db
      .insert(messengerMessages)
      .values({
        id: makeId('mmsg'),
        conversationId: params.conversationId,
        externalMid: (params.externalMid ?? '').slice(0, 200),
        senderType: params.senderType,
        senderName: params.senderName.slice(0, 100),
        text: params.text.slice(0, 2000),
        deliveryStatus: params.deliveryStatus,
        errorMessage: (params.errorMessage ?? '').slice(0, 300),
        createdAt: msgTime,
      })
      .returning();

    await db
      .update(messengerConversations)
      .set({
        lastMessagePreview: params.text.slice(0, 140),
        lastMessageAt: msgTime,
        status: 'open',
        unreadCount:
          params.senderType === 'customer'
            ? sql`${messengerConversations.unreadCount} + 1`
            : 0,
        updatedAt: new Date(),
      })
      .where(eq(messengerConversations.id, params.conversationId));

    return { message: inserted[0], duplicate: false };
  } catch (error) {
    dbError('addMessengerMessage', error);
  }
}

export async function listAllConversations() {
  try {
    return await db
      .select()
      .from(messengerConversations)
      .orderBy(desc(messengerConversations.lastMessageAt))
      .limit(150);
  } catch (error) {
    dbError('listAllConversations', error);
  }
}

export async function listMessagesForConversation(conversationId: string) {
  try {
    return await db
      .select()
      .from(messengerMessages)
      .where(eq(messengerMessages.conversationId, conversationId))
      .orderBy(asc(messengerMessages.createdAt))
      .limit(250);
  } catch (error) {
    dbError('listMessagesForConversation', error);
  }
}

export async function markConversationReadByAdmin(conversationId: string) {
  try {
    await db
      .update(messengerConversations)
      .set({ unreadCount: 0, updatedAt: new Date() })
      .where(eq(messengerConversations.id, conversationId));
  } catch (error) {
    dbError('markConversationReadByAdmin', error);
  }
}

export async function updateConversationStatus(
  conversationId: string,
  status: 'open' | 'resolved' | 'archived',
) {
  try {
    const rows = await db
      .update(messengerConversations)
      .set({ status, updatedAt: new Date() })
      .where(eq(messengerConversations.id, conversationId))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    dbError('updateConversationStatus', error);
  }
}

export async function deleteMessengerConversation(conversationId: string) {
  try {
    const rows = await db
      .delete(messengerConversations)
      .where(eq(messengerConversations.id, conversationId))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    dbError('deleteMessengerConversation', error);
  }
}

export async function markMessagesDeliveredOrReadByWatermark(params: {
  psid: string;
  watermarkMs: number;
  status: 'delivered' | 'read';
}) {
  try {
    const convs = await db
      .select()
      .from(messengerConversations)
      .where(and(eq(messengerConversations.channel, 'facebook_messenger'), eq(messengerConversations.psid, params.psid)))
      .limit(1);
    const conv = convs[0];
    if (!conv) return null;

    const cutoff = new Date(params.watermarkMs);
    await db
      .update(messengerMessages)
      .set({ deliveryStatus: params.status })
      .where(
        and(
          eq(messengerMessages.conversationId, conv.id),
          eq(messengerMessages.senderType, 'admin'),
          lte(messengerMessages.createdAt, cutoff),
        ),
      );

    return conv.id;
  } catch (error) {
    dbError('markMessagesDeliveredOrReadByWatermark', error);
  }
}
