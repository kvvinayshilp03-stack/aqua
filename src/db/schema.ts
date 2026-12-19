import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const farmers = pgTable('farmers', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  farmerName: text('farmer_name').notNull(),
  mobileNumber: text('mobile_number').notNull(),
  village: text('village').notNull(),
  email: text('email').notNull(),
  alarmEnabled: boolean('alarm_enabled').notNull().default(true),
  browserNotificationsEnabled: boolean('browser_notifications_enabled').notNull().default(true),
  smsAlertsEnabled: boolean('sms_alerts_enabled').notNull().default(true),
  advanceMinutes: integer('advance_minutes').notNull().default(30),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const crops = pgTable('crops', {
  id: text('id').primaryKey(),
  farmerId: text('farmer_id')
    .references(() => farmers.uid, { onDelete: 'cascade' })
    .notNull(),
  farmerName: text('farmer_name').notNull(),
  mobileNumber: text('mobile_number').notNull(),
  cropType: text('crop_type').notNull(),
  soilType: text('soil_type').notNull(),
  lastWateringDate: text('last_watering_date').notNull(),
  lastWateringTime: text('last_watering_time').notNull(),
  lastWateringIso: text('last_watering_iso').notNull(),
  plantingDate: text('planting_date').notNull(),
  landArea: doublePrecision('land_area').notNull(),
  landUnit: text('land_unit').notNull(),
  location: text('location').notNull(),
  growthStage: text('growth_stage').notNull(),
  intervalHours: doublePrecision('interval_hours').notNull(),
  nextWateringIso: text('next_watering_iso').notNull(),
  weatherAdjustmentNote: text('weather_adjustment_note').notNull().default(''),
  status: text('status').notNull().default('completed'),
  advanceAlertSentForIso: text('advance_alert_sent_for_iso').notNull().default(''),
  dueAlertSentForIso: text('due_alert_sent_for_iso').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: text('id').primaryKey(),
  farmerId: text('farmer_id')
    .references(() => farmers.uid, { onDelete: 'cascade' })
    .notNull(),
  cropId: text('crop_id').notNull(),
  cropName: text('crop_name').notNull(),
  farmerName: text('farmer_name').notNull(),
  mobileNumber: text('mobile_number').notNull(),
  channel: text('channel').notNull(),
  alertKind: text('alert_kind').notNull(),
  message: text('message').notNull(),
  deliveryStatus: text('delivery_status').notNull(),
  providerRef: text('provider_ref').notNull().default(''),
  scheduledForIso: text('scheduled_for_iso').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const cropSoilConfigs = pgTable('crop_soil_configs', {
  id: text('id').primaryKey(),
  cropType: text('crop_type').notNull(),
  baseIntervalHours: doublePrecision('base_interval_hours').notNull(),
  waterRequirementLitersPerSqm: doublePrecision('water_requirement_liters_per_sqm').notNull(),
  notes: text('notes').notNull().default(''),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const activityLogs = pgTable('activity_logs', {
  id: text('id').primaryKey(),
  actorId: text('actor_id').notNull(),
  actorName: text('actor_name').notNull(),
  actorRole: text('actor_role').notNull(),
  action: text('action').notNull(),
  target: text('target').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const farmersRelations = relations(farmers, ({ many }) => ({
  crops: many(crops),
  notifications: many(notifications),
}));

export const cropsRelations = relations(crops, ({ one }) => ({
  farmer: one(farmers, {
    fields: [crops.farmerId],
    references: [farmers.uid],
  }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  farmer: one(farmers, {
    fields: [notifications.farmerId],
    references: [farmers.uid],
  }),
}));

export const messengerConversations = pgTable('messenger_conversations', {
  id: text('id').primaryKey(),
  channel: text('channel').notNull().default('website_widget'),
  psid: text('psid').notNull().default(''),
  visitorSessionId: text('visitor_session_id').notNull().default(''),
  customerName: text('customer_name').notNull(),
  customerAvatar: text('customer_avatar').notNull().default(''),
  status: text('status').notNull().default('open'),
  unreadCount: integer('unread_count').notNull().default(0),
  lastMessagePreview: text('last_message_preview').notNull().default(''),
  lastMessageAt: timestamp('last_message_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const messengerMessages = pgTable('messenger_messages', {
  id: text('id').primaryKey(),
  conversationId: text('conversation_id')
    .references(() => messengerConversations.id, { onDelete: 'cascade' })
    .notNull(),
  externalMid: text('external_mid').notNull().default(''),
  senderType: text('sender_type').notNull(),
  senderName: text('sender_name').notNull(),
  text: text('text').notNull(),
  deliveryStatus: text('delivery_status').notNull().default('sent'),
  errorMessage: text('error_message').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const messengerConversationsRelations = relations(messengerConversations, ({ many }) => ({
  messages: many(messengerMessages),
}));

export const messengerMessagesRelations = relations(messengerMessages, ({ one }) => ({
  conversation: one(messengerConversations, {
    fields: [messengerMessages.conversationId],
    references: [messengerConversations.id],
  }),
}));

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: text('id').primaryKey(),
  farmerId: text('farmer_id')
    .references(() => farmers.uid, { onDelete: 'cascade' })
    .notNull(),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  authKey: text('auth_key').notNull(),
  userAgent: text('user_agent').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const pushSubscriptionsRelations = relations(pushSubscriptions, ({ one }) => ({
  farmer: one(farmers, {
    fields: [pushSubscriptions.farmerId],
    references: [farmers.uid],
  }),
}));

export const serverConfig = pgTable('server_config', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

