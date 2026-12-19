export type SoilType =
  | 'Sandy Soil'
  | 'Clay Soil'
  | 'Loamy Soil'
  | 'Black Soil'
  | 'Red Soil';

export type LandUnit = 'Acres' | 'Hectares' | 'Bigha' | 'Sq. Meters';

export type GrowthStage = 'Seedling' | 'Vegetative' | 'Flowering' | 'Maturity';

export type CropScheduleStatus = 'completed' | 'approaching' | 'due' | 'snoozed';

export type AlertStatusKind = 'completed' | 'approaching' | 'due';

export interface FarmerProfile {
  uid: string;
  farmerName: string;
  mobileNumber: string;
  village: string;
  email: string;
  alarmEnabled: boolean;
  browserNotificationsEnabled: boolean;
  smsAlertsEnabled: boolean;
  advanceMinutes: number;
  status: 'active' | 'suspended';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CropSchedule {
  id: string;
  farmerId: string;
  farmerName: string;
  mobileNumber: string;
  cropType: string;
  soilType: SoilType;
  lastWateringDate: string;
  lastWateringTime: string;
  lastWateringIso: string;
  plantingDate: string;
  landArea: number;
  landUnit: LandUnit;
  location: string;
  growthStage: GrowthStage;
  intervalHours: number;
  nextWateringIso: string;
  weatherAdjustmentNote: string;
  status: CropScheduleStatus;
  advanceAlertSentForIso: string;
  dueAlertSentForIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface NotificationRecord {
  id: string;
  farmerId: string;
  cropId: string;
  cropName: string;
  farmerName: string;
  mobileNumber: string;
  channel: 'SMS' | 'Browser' | 'Alarm' | 'Google Chat' | 'Push Alarm';
  alertKind: 'advance' | 'due' | 'manual_test' | 'completed';
  message: string;
  deliveryStatus: 'sent' | 'delivered_sandbox' | 'acknowledged' | 'snoozed' | 'failed';
  providerRef: string;
  scheduledForIso: string;
  createdAt?: unknown;
}

export interface CropSoilConfig {
  id: string;
  cropType: string;
  baseIntervalHours: number;
  waterRequirementLitersPerSqm: number;
  notes: string;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface ActivityLog {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: 'farmer' | 'admin' | 'system';
  action: string;
  target: string;
  createdAt?: unknown;
}

export interface WeatherSummary {
  locationName: string;
  temperatureC: number;
  humidityPct: number;
  precipitationMm: number;
  windKmh: number;
  conditionLabel: string;
  multiplier: number;
  advisory: string;
  source: 'open-meteo' | 'seasonal-baseline';
}

export type AppPage =
  | 'home'
  | 'farmer-login'
  | 'farmer-register'
  | 'dashboard'
  | 'crop-entry'
  | 'timings-alerts'
  | 'google-chat'
  | 'admin-login'
  | 'admin-portal';

export type MessengerChannel = 'facebook_messenger' | 'website_widget';
export type MessengerConversationStatus = 'open' | 'resolved' | 'archived';
export type MessengerDeliveryStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface MessengerConversation {
  id: string;
  channel: MessengerChannel;
  psid: string;
  visitorSessionId: string;
  customerName: string;
  customerAvatar: string;
  status: MessengerConversationStatus;
  unreadCount: number;
  lastMessagePreview: string;
  lastMessageAt: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MessengerMessage {
  id: string;
  conversationId: string;
  externalMid: string;
  senderType: 'customer' | 'admin';
  senderName: string;
  text: string;
  deliveryStatus: MessengerDeliveryStatus;
  errorMessage: string;
  createdAt: string;
}

export interface MessengerPublicConfig {
  pageId: string;
  pageLink: string;
  metaConfigured: boolean;
}

export interface MessengerSetupStatus {
  hasPageAccessToken: boolean;
  hasAppSecret: boolean;
  hasVerifyToken: boolean;
  hasPageId: boolean;
  pageId: string;
}

