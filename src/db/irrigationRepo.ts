import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  activityLogs,
  cropSoilConfigs,
  crops,
  farmers,
  notifications,
} from './schema.ts';

function dbError(label: string, error: unknown): never {
  console.error(`${label}:`, error);
  throw new Error('Database operation failed. Please try again.', { cause: error });
}

export async function getFarmerByUid(uid: string) {
  try {
    const rows = await db.select().from(farmers).where(eq(farmers.uid, uid)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    dbError('getFarmerByUid', error);
  }
}

export async function upsertFarmerProfile(input: {
  uid: string;
  farmerName: string;
  mobileNumber: string;
  village: string;
  email: string;
  alarmEnabled?: boolean;
  browserNotificationsEnabled?: boolean;
  smsAlertsEnabled?: boolean;
  advanceMinutes?: number;
}) {
  try {
    const result = await db
      .insert(farmers)
      .values({
        uid: input.uid,
        farmerName: input.farmerName,
        mobileNumber: input.mobileNumber,
        village: input.village,
        email: input.email,
        alarmEnabled: input.alarmEnabled ?? true,
        browserNotificationsEnabled: input.browserNotificationsEnabled ?? true,
        smsAlertsEnabled: input.smsAlertsEnabled ?? true,
        advanceMinutes: input.advanceMinutes ?? 30,
        status: 'active',
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: farmers.uid,
        set: {
          farmerName: input.farmerName,
          mobileNumber: input.mobileNumber,
          village: input.village,
          email: input.email,
          updatedAt: new Date(),
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    dbError('upsertFarmerProfile', error);
  }
}

export async function updateFarmerPreferences(
  uid: string,
  patch: Partial<{
    alarmEnabled: boolean;
    browserNotificationsEnabled: boolean;
    smsAlertsEnabled: boolean;
    advanceMinutes: number;
  }>,
) {
  try {
    const result = await db
      .update(farmers)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(farmers.uid, uid))
      .returning();
    return result[0] ?? null;
  } catch (error) {
    dbError('updateFarmerPreferences', error);
  }
}

export async function getCropsForFarmer(farmerUid: string) {
  try {
    return await db
      .select()
      .from(crops)
      .where(eq(crops.farmerId, farmerUid))
      .orderBy(crops.nextWateringIso);
  } catch (error) {
    dbError('getCropsForFarmer', error);
  }
}

export async function createCropSchedule(input: {
  id: string;
  farmerId: string;
  farmerName: string;
  mobileNumber: string;
  cropType: string;
  soilType: string;
  lastWateringDate: string;
  lastWateringTime: string;
  lastWateringIso: string;
  plantingDate: string;
  landArea: number;
  landUnit: string;
  location: string;
  growthStage: string;
  intervalHours: number;
  nextWateringIso: string;
  weatherAdjustmentNote: string;
  status: string;
}) {
  try {
    const rows = await db
      .insert(crops)
      .values({
        ...input,
        advanceAlertSentForIso: '',
        dueAlertSentForIso: '',
        updatedAt: new Date(),
      })
      .returning();
    return rows[0];
  } catch (error) {
    dbError('createCropSchedule', error);
  }
}

export async function updateCropScheduleOwned(
  cropId: string,
  farmerUid: string,
  patch: Partial<{
    farmerName: string;
    mobileNumber: string;
    cropType: string;
    soilType: string;
    lastWateringDate: string;
    lastWateringTime: string;
    lastWateringIso: string;
    plantingDate: string;
    landArea: number;
    landUnit: string;
    location: string;
    growthStage: string;
    intervalHours: number;
    nextWateringIso: string;
    weatherAdjustmentNote: string;
    status: string;
    advanceAlertSentForIso: string;
    dueAlertSentForIso: string;
  }>,
) {
  try {
    const rows = await db
      .update(crops)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(crops.id, cropId), eq(crops.farmerId, farmerUid)))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    dbError('updateCropScheduleOwned', error);
  }
}

export async function deleteCropOwned(cropId: string, farmerUid: string) {
  try {
    const rows = await db
      .delete(crops)
      .where(and(eq(crops.id, cropId), eq(crops.farmerId, farmerUid)))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    dbError('deleteCropOwned', error);
  }
}

export async function getNotificationsForFarmer(farmerUid: string) {
  try {
    return await db
      .select()
      .from(notifications)
      .where(eq(notifications.farmerId, farmerUid))
      .orderBy(desc(notifications.createdAt))
      .limit(60);
  } catch (error) {
    dbError('getNotificationsForFarmer', error);
  }
}

export async function createNotificationRecord(input: {
  id: string;
  farmerId: string;
  cropId: string;
  cropName: string;
  farmerName: string;
  mobileNumber: string;
  channel: string;
  alertKind: string;
  message: string;
  deliveryStatus: string;
  providerRef: string;
  scheduledForIso: string;
}) {
  try {
    const rows = await db.insert(notifications).values(input).returning();
    return rows[0];
  } catch (error) {
    dbError('createNotificationRecord', error);
  }
}

export async function getAllCropConfigs() {
  try {
    return await db.select().from(cropSoilConfigs).orderBy(cropSoilConfigs.cropType);
  } catch (error) {
    dbError('getAllCropConfigs', error);
  }
}

export async function upsertCropConfig(input: {
  id: string;
  cropType: string;
  baseIntervalHours: number;
  waterRequirementLitersPerSqm: number;
  notes: string;
  updatedBy: string;
}) {
  try {
    const rows = await db
      .insert(cropSoilConfigs)
      .values({ ...input, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: cropSoilConfigs.id,
        set: {
          cropType: input.cropType,
          baseIntervalHours: input.baseIntervalHours,
          waterRequirementLitersPerSqm: input.waterRequirementLitersPerSqm,
          notes: input.notes,
          updatedBy: input.updatedBy,
          updatedAt: new Date(),
        },
      })
      .returning();
    return rows[0];
  } catch (error) {
    dbError('upsertCropConfig', error);
  }
}

export async function createActivityLog(input: {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  action: string;
  target: string;
}) {
  try {
    const rows = await db.insert(activityLogs).values(input).returning();
    return rows[0];
  } catch (error) {
    dbError('createActivityLog', error);
  }
}

export async function getAdminOverview() {
  try {
    const [allFarmers, allCrops, allNotifs, allLogs] = await Promise.all([
      db.select().from(farmers).orderBy(desc(farmers.createdAt)).limit(200),
      db.select().from(crops).orderBy(crops.nextWateringIso).limit(300),
      db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(200),
      db.select().from(activityLogs).orderBy(desc(activityLogs.createdAt)).limit(200),
    ]);
    return {
      farmers: allFarmers,
      crops: allCrops,
      notifications: allNotifs,
      activityLogs: allLogs,
    };
  } catch (error) {
    dbError('getAdminOverview', error);
  }
}

export async function adminSetFarmerStatus(uid: string, status: 'active' | 'suspended') {
  try {
    const rows = await db
      .update(farmers)
      .set({ status, updatedAt: new Date() })
      .where(eq(farmers.uid, uid))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    dbError('adminSetFarmerStatus', error);
  }
}

export async function adminDeleteFarmer(uid: string) {
  try {
    const rows = await db.delete(farmers).where(eq(farmers.uid, uid)).returning();
    return rows[0] ?? null;
  } catch (error) {
    dbError('adminDeleteFarmer', error);
  }
}
