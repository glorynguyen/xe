import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { Feedback, MaintenanceRecord, ReminderType, User, Vehicle } from '../types';
import { DEFAULT_REMINDER_TYPES } from './defaults';

/** Everything an admin needs to inspect a single user, mirroring their own view. */
export interface UserDetail {
  user: User;
  vehicles: Vehicle[];
  records: MaintenanceRecord[];
  reminderTypes: ReminderType[];
}

const toDate = (value: unknown): Date | undefined =>
  value instanceof Timestamp ? value.toDate() : value instanceof Date ? value : undefined;

const toString = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value.trim() ? value : fallback;

const toOptionalString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null;

export type EmailDeliveryStatus =
  | 'accepted'
  | 'sent'
  | 'delivered'
  | 'delivery_delayed'
  | 'bounced'
  | 'complained'
  | 'failed'
  | 'suppressed';

export interface EmailHistoryRecord {
  id: string;
  feedbackId: string | null;
  feedbackTitle: string;
  mode: 'feedback' | 'test';
  recipient: string;
  subject: string;
  message: string;
  adminUid: string;
  adminEmail: string;
  resendId: string;
  status: EmailDeliveryStatus;
  sentAt?: Date;
}

export interface EmailSendResult {
  accepted: boolean;
  historySaved: boolean;
  emailId?: string;
}

export interface EmailStatusUpdate {
  status: EmailDeliveryStatus;
  eventType: string;
  eventAt: number;
}

export interface ErrorReportRecord {
  id: string;
  source: string;
  name: string;
  message: string;
  stack: string;
  componentStack: string;
  appVersion: string;
  commit: string;
  buildTime: string;
  page: string;
  platform: string;
  language: string;
  online: boolean;
  fingerprint: string;
  timestamp?: Date;
}

export const adminService = {
  /** Fetches feedback submissions for the admin feedback inbox. */
  async getAllFeedback(): Promise<Feedback[]> {
    const feedbackSnapshot = await getDocs(collection(db, 'feedback'));

    return feedbackSnapshot.docs
      .map((feedbackDoc) => {
        // Firestore data is untrusted at runtime. Normalize every value before it can be searched
        // or rendered so a malformed document cannot take down the admin feedback page.
        const data = feedbackDoc.data() as Record<string, unknown>;
        return {
          id: feedbackDoc.id,
          userId: toString(data.userId, 'anonymous'),
          title: toString(data.title, 'Untitled feedback'),
          description: toString(data.description, ''),
          email: toOptionalString(data.email),
          timestamp: toDate(data.timestamp),
        };
      })
      .sort((a, b) => (b.timestamp?.getTime() || 0) - (a.timestamp?.getTime() || 0));
  },

  /**
   * Sends a feedback reply through the authenticated server-side email endpoint.
   * The endpoint re-checks the admin role and loads the recipient from Firestore.
   */
  async sendFeedbackReply(feedbackId: string, subject: string, message: string): Promise<EmailSendResult> {
    const endpoint = import.meta.env.VITE_FEEDBACK_EMAIL_API_URL;
    const currentUser = auth.currentUser;
    if (!endpoint) throw new Error('Feedback email endpoint is not configured');
    if (!currentUser) throw new Error('You must be signed in to send feedback replies');

    const idToken = await currentUser.getIdToken();
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ feedbackId, subject, message }),
    });

    const result = (await response.json().catch(() => null)) as (EmailSendResult & { error?: string }) | null;
    if (!response.ok) throw new Error(result?.error || 'Unable to send feedback reply');
    return result || { accepted: true, historySaved: false };
  },
  /**
   * Sends a test email to the authenticated admin's own Firebase account email.
   * The Worker resolves the recipient from the authenticated ID token, never from client input.
   */
  async sendTestEmail(): Promise<EmailSendResult> {
    const endpoint = import.meta.env.VITE_FEEDBACK_EMAIL_API_URL;
    const currentUser = auth.currentUser;
    if (!endpoint) throw new Error('Feedback email endpoint is not configured');
    if (!currentUser) throw new Error('You must be signed in to send a test email');
    if (!currentUser.email) throw new Error('Your account does not have an email address');

    const idToken = await currentUser.getIdToken();
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'test',
        subject: 'Oil Reminder email delivery test',
        message: 'This is a test email from Oil Reminder. Your email delivery configuration is working if you received this message.',
      }),
    });

    const result = (await response.json().catch(() => null)) as (EmailSendResult & { error?: string }) | null;
    if (!response.ok) throw new Error(result?.error || 'Unable to send test email');
    return result || { accepted: true, historySaved: false };
  },

  /** Loads immutable email send records. Firestore rules restrict this to admins. */
  async getAllEmailHistory(): Promise<EmailHistoryRecord[]> {
    const snapshot = await getDocs(
      query(collection(db, 'feedbackEmailHistory'), orderBy('sentAt', 'desc'), limit(200)),
    );
    return snapshot.docs.map((emailDoc) => {
      const data = emailDoc.data() as Record<string, unknown>;
      const mode = data.mode === 'test' ? 'test' : 'feedback';
      const allowedStatuses: EmailDeliveryStatus[] = [
        'accepted', 'sent', 'delivered', 'delivery_delayed',
        'bounced', 'complained', 'failed', 'suppressed',
      ];
      const status = allowedStatuses.includes(data.status as EmailDeliveryStatus)
        ? (data.status as EmailDeliveryStatus)
        : 'accepted';
      return {
        id: emailDoc.id,
        feedbackId: toOptionalString(data.feedbackId),
        feedbackTitle: toString(data.feedbackTitle, mode === 'test' ? 'Email delivery test' : 'Feedback submission'),
        mode,
        recipient: toString(data.recipient, ''),
        subject: toString(data.subject, ''),
        message: toString(data.message, ''),
        adminUid: toString(data.adminUid, ''),
        adminEmail: toString(data.adminEmail, ''),
        resendId: toString(data.resendId, emailDoc.id),
        status,
        sentAt: toDate(data.sentAt),
      };
    });
  },

  /** Reads delivery events from the authenticated Worker; clients cannot write statuses. */
  async getEmailStatuses(emailIds: string[]): Promise<Record<string, EmailStatusUpdate>> {
    if (emailIds.length === 0) return {};
    const endpoint = import.meta.env.VITE_FEEDBACK_EMAIL_API_URL;
    const currentUser = auth.currentUser;
    if (!endpoint) throw new Error('Feedback email endpoint is not configured');
    if (!currentUser) throw new Error('You must be signed in to view email delivery statuses');
    const idToken = await currentUser.getIdToken();
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ mode: 'statuses', emailIds: emailIds.slice(0, 50) }),
    });
    if (!response.ok) {
      const result = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(result?.error || 'Unable to load email delivery statuses');
    }
    const result = (await response.json()) as { statuses?: Record<string, EmailStatusUpdate> };
    return result.statuses || {};
  },

  /** Fetches client error reports. Firestore rules restrict this to admins. */
  async getAllErrorReports(): Promise<ErrorReportRecord[]> {
    const snapshot = await getDocs(
      query(collection(db, 'errorReports'), orderBy('capturedAt', 'desc'), limit(100)),
    );
    return snapshot.docs
      .map((reportDoc) => {
        const data = reportDoc.data() as Record<string, unknown>;
        return {
          id: reportDoc.id,
          source: toString(data.source, 'unknown'),
          name: toString(data.name, 'Error'),
          message: toString(data.message, ''),
          stack: toString(data.stack, ''),
          componentStack: toString(data.componentStack, ''),
          appVersion: toString(data.appVersion, 'unknown'),
          commit: toString(data.commit, 'unknown'),
          buildTime: toString(data.buildTime, ''),
          page: toString(data.page, ''),
          platform: toString(data.platform, ''),
          language: toString(data.language, ''),
          online: data.online === true,
          fingerprint: toString(data.fingerprint, ''),
          timestamp: typeof data.capturedAt === 'string' ? new Date(data.capturedAt) : undefined,
        };
      })
      .sort((a, b) => (b.timestamp?.getTime() || 0) - (a.timestamp?.getTime() || 0));
  },

  /**
   * Fetches all users from the Firestore collection.
   * Only accessible by admin users due to Firestore Security Rules.
   */
  async getAllUsers(): Promise<User[]> {
    const usersCol = collection(db, 'users');
    const usersSnapshot = await getDocs(usersCol);

    const vehiclesCol = collection(db, 'vehicles');
    const vehiclesSnapshot = await getDocs(vehiclesCol);

    const maintenanceCol = collection(db, 'maintenanceRecords');
    const maintenanceSnapshot = await getDocs(maintenanceCol);

    // Count vehicles per user
    const vehicleCounts: Record<string, number> = {};
    vehiclesSnapshot.docs.forEach((doc) => {
      const vehicleData = doc.data();
      const userId = vehicleData.userId;
      if (userId) {
        vehicleCounts[userId] = (vehicleCounts[userId] || 0) + 1;
      }
    });

    // Count maintenance records per user
    const maintenanceCounts: Record<string, number> = {};
    maintenanceSnapshot.docs.forEach((doc) => {
      const recordData = doc.data();
      const userId = recordData.userId;
      if (userId) {
        maintenanceCounts[userId] = (maintenanceCounts[userId] || 0) + 1;
      }
    });

    const users = usersSnapshot.docs.map((doc) => {
      const data = doc.data();
      const uid = doc.id;
      return {
        uid,
        email: data.email || null,
        displayName: data.displayName || null,
        photoURL: data.photoURL || null,
        role: data.role || 'user',
        createdAt: data.createdAt instanceof Timestamp ? data.createdAt.toDate() : undefined,
        lastActiveAt:
          data.lastActiveAt instanceof Timestamp ? data.lastActiveAt.toDate() : undefined,
        vehicleCount: vehicleCounts[uid] || 0,
        maintenanceRecordCount: maintenanceCounts[uid] || 0,
      };
    });

    // Sort by lastActiveAt desc manually to handle users without the field
    return users.sort((a, b) => {
      const timeA = a.lastActiveAt?.getTime() || 0;
      const timeB = b.lastActiveAt?.getTime() || 0;
      return timeB - timeA;
    });
  },

  /**
   * Calculates growth metrics based on the user list.
   */
  getGrowthMetrics(users: User[]) {
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const totalUsers = users.length;
    const activeUsers30d = users.filter(
      (u) => u.lastActiveAt && u.lastActiveAt >= thirtyDaysAgo,
    ).length;

    return {
      totalUsers,
      activeUsers30d,
    };
  },

  /**
   * Fetches a single user along with their vehicles, maintenance records,
   * reminder types, and signed-in devices. Admin-only (enforced by rules).
   */
  async getUserDetail(uid: string): Promise<UserDetail> {
    const userSnap = await getDoc(doc(db, 'users', uid));
    if (!userSnap.exists()) {
      throw new Error('User not found');
    }
    const data = userSnap.data();
    const user: User = {
      uid,
      email: data.email || null,
      displayName: data.displayName || null,
      photoURL: data.photoURL || null,
      fcmToken: data.fcmToken || null,
      notificationsEnabled: Boolean(data.fcmToken),
      currency: data.currency || undefined,
      role: data.role || 'user',
      createdAt: toDate(data.createdAt),
      lastActiveAt: toDate(data.lastActiveAt),
    };

    const [vehiclesSnap, recordsSnap, typesSnap] = await Promise.all([
      getDocs(query(collection(db, 'vehicles'), where('userId', '==', uid))),
      getDocs(query(collection(db, 'maintenanceRecords'), where('userId', '==', uid))),
      getDocs(query(collection(db, 'reminderTypes'), where('userId', '==', uid))),
    ]);

    const vehicles: Vehicle[] = vehiclesSnap.docs.map((vehicleDoc) => {
      const v = vehicleDoc.data();
      return {
        ...v,
        id: vehicleDoc.id,
        createdAt: toDate(v.createdAt) || new Date(0),
        updatedAt: toDate(v.updatedAt) || new Date(0),
      } as Vehicle;
    });

    const records: MaintenanceRecord[] = recordsSnap.docs
      .map((recordDoc) => {
        const r = recordDoc.data();
        return {
          ...r,
          id: recordDoc.id,
          date: toDate(r.date) || new Date(0),
          warrantyUntilDate: toDate(r.warrantyUntilDate),
          createdAt: toDate(r.createdAt) || new Date(0),
          receiptPhotos: r.receiptPhotos ?? [],
        } as MaintenanceRecord;
      })
      .sort((a, b) => b.date.getTime() - a.date.getTime());

    const customTypes: ReminderType[] = typesSnap.docs.map((typeDoc) => {
      const t = typeDoc.data();
      return {
        id: typeDoc.id,
        name: t.name,
        icon: t.icon,
        isCustom: true,
        vehicleId: t.vehicleId,
        defaultIntervalKm: t.defaultIntervalKm,
        defaultIntervalDays: t.defaultIntervalDays,
      } as ReminderType;
    });

    return {
      user,
      vehicles,
      records,
      reminderTypes: [...DEFAULT_REMINDER_TYPES, ...customTypes],
    };
  },

  /** Admin-only: delete a single maintenance record on a user's behalf. */
  async deleteMaintenanceRecord(recordId: string): Promise<void> {
    await deleteDoc(doc(db, 'maintenanceRecords', recordId));
  },

  /**
   * Admin-only: delete a vehicle and cascade-delete its maintenance records
   * so no orphaned records remain.
   */
  async deleteVehicle(vehicleId: string): Promise<void> {
    const recordsSnap = await getDocs(
      query(collection(db, 'maintenanceRecords'), where('vehicleId', '==', vehicleId)),
    );
    await Promise.all(recordsSnap.docs.map((recordDoc) => deleteDoc(recordDoc.ref)));
    await deleteDoc(doc(db, 'vehicles', vehicleId));
  },
};
