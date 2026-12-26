import { vi, describe, test, expect, beforeEach } from 'vitest';
import { adminService } from './adminService';
import { collection, deleteDoc, doc, getDoc, getDocs, Timestamp } from 'firebase/firestore';

vi.mock('./firebase', () => ({
  db: {},
  auth: { currentUser: { email: 'admin@example.com', getIdToken: vi.fn().mockResolvedValue('firebase-id-token') } },
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  getDocs: vi.fn(),
  getDoc: vi.fn(),
  doc: vi.fn((...args: unknown[]) => ({ ref: args })),
  deleteDoc: vi.fn().mockResolvedValue(undefined),
  query: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  where: vi.fn(),
  Timestamp: class {
    seconds: number;
    nanoseconds: number;
    constructor(seconds: number, nanoseconds: number) {
      this.seconds = seconds;
      this.nanoseconds = nanoseconds;
    }
    toDate() {
      return new Date(this.seconds * 1000);
    }
    static fromDate(date: Date) {
      return new this(Math.floor(date.getTime() / 1000), 0);
    }
    static now() {
      return this.fromDate(new Date());
    }
  },
}));

describe('adminService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('sendFeedbackReply', () => {
    test('calls the protected email endpoint with the Firebase ID token', async () => {
      vi.stubEnv('VITE_FEEDBACK_EMAIL_API_URL', 'https://mail-api.example.workers.dev');
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: vi.fn().mockResolvedValue({ accepted: true, historySaved: true }) });
      vi.stubGlobal('fetch', fetchMock);

      await expect(
        adminService.sendFeedbackReply('feedback-1', 'Re: Feedback', 'Thanks for writing.'),
      ).resolves.toMatchObject({ accepted: true, historySaved: true });

      expect(fetchMock).toHaveBeenCalledWith('https://mail-api.example.workers.dev', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer firebase-id-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          feedbackId: 'feedback-1',
          subject: 'Re: Feedback',
          message: 'Thanks for writing.',
        }),
      });
    });

    test('sends a test email without accepting a recipient from the client', async () => {
      vi.stubEnv('VITE_FEEDBACK_EMAIL_API_URL', 'https://mail-api.example.workers.dev');
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: vi.fn().mockResolvedValue({ accepted: true, historySaved: true }) });
      vi.stubGlobal('fetch', fetchMock);

      await expect(adminService.sendTestEmail()).resolves.toMatchObject({ accepted: true, historySaved: true });

      expect(fetchMock).toHaveBeenCalledWith('https://mail-api.example.workers.dev', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer firebase-id-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mode: 'test',
          subject: 'Oil Reminder email delivery test',
          message: 'This is a test email from Oil Reminder. Your email delivery configuration is working if you received this message.',
        }),
      });
    });

    test('does not send when the endpoint is not configured', async () => {
      vi.stubEnv('VITE_FEEDBACK_EMAIL_API_URL', '');
      await expect(
        adminService.sendFeedbackReply('feedback-1', 'Re: Feedback', 'Thanks for writing.'),
      ).rejects.toThrow('Feedback email endpoint is not configured');
    });
  });

  describe('getAllUsers', () => {
    test('should fetch all users, vehicles, and maintenance records and combine them', async () => {
      const now = new Date();
      const mockUsers = [
        {
          id: 'user1',
          data: () => ({
            email: 'user1@test.com',
            displayName: 'User One',
            role: 'admin',
            lastActiveAt: new Timestamp(now.getTime() / 1000, 0),
            createdAt: new Timestamp(now.getTime() / 1000, 0),
          }),
        },
        {
          id: 'user2',
          data: () => ({
            email: 'user2@test.com',
            displayName: 'User Two',
            role: 'user',
            // Missing lastActiveAt
          }),
        },
        {
          id: 'user3',
          data: () => ({
            createdAt: 'not-a-timestamp',
            lastActiveAt: 'not-a-timestamp',
          }),
        },
      ];

      const mockVehicles = [
        { data: () => ({ userId: 'user1' }) },
        { data: () => ({ userId: 'user1' }) },
        { data: () => ({ userId: 'user2' }) },
        { data: () => ({ userId: null }) }, // Missing userId
      ];

      const mockMaintenance = [
        { data: () => ({ userId: 'user1' }) },
        { data: () => ({ userId: 'user2' }) },
        { data: () => ({ userId: 'user2' }) },
        { data: () => ({ userId: 'user2' }) },
        { data: () => ({}) }, // Missing userId
      ];

      (getDocs as any)
        .mockResolvedValueOnce({ docs: mockUsers }) // users
        .mockResolvedValueOnce({ docs: mockVehicles }) // vehicles
        .mockResolvedValueOnce({ docs: mockMaintenance }); // maintenance

      const users = await adminService.getAllUsers();

      expect(users).toHaveLength(3);
      expect(collection).toHaveBeenCalledWith(expect.anything(), 'users');
      expect(collection).toHaveBeenCalledWith(expect.anything(), 'vehicles');
      expect(collection).toHaveBeenCalledWith(expect.anything(), 'maintenanceRecords');

      const u1 = users.find((u) => u.uid === 'user1');
      expect(u1?.vehicleCount).toBe(2);
      expect(u1?.maintenanceRecordCount).toBe(1);
      expect(u1?.role).toBe('admin');

      const u2 = users.find((u) => u.uid === 'user2');
      expect(u2?.vehicleCount).toBe(1);
      expect(u2?.maintenanceRecordCount).toBe(3);
      expect(u2?.role).toBe('user');
    });

    test('should sort users by lastActiveAt desc', async () => {
      const now = new Date();
      const yesterday = new Date(now.getTime() - 86400000);

      const mockUsers = [
        {
          id: 'user-old',
          data: () => ({
            lastActiveAt: new Timestamp(yesterday.getTime() / 1000, 0),
          }),
        },
        {
          id: 'user-new',
          data: () => ({
            lastActiveAt: new Timestamp(now.getTime() / 1000, 0),
          }),
        },
        {
          id: 'user-none',
          data: () => ({}),
        },
        {
          id: 'user-none-2',
          data: () => ({}),
        },
      ];

      (getDocs as any)
        .mockResolvedValueOnce({ docs: mockUsers })
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({ docs: [] });

      const users = await adminService.getAllUsers();

      expect(users[0].uid).toBe('user-new');
      expect(users[1].uid).toBe('user-old');
      expect(users[2].uid).toBe('user-none');
    });
  });

  describe('getAllFeedback', () => {
    test('maps feedback fields and returns the newest submissions first', async () => {
      const older = new Date('2024-01-01T12:00:00Z');
      const newer = new Date('2024-02-01T12:00:00Z');
      (getDocs as any).mockResolvedValueOnce({
        docs: [
          {
            id: 'older-feedback',
            data: () => ({
              userId: 'user-1',
              title: 'Older idea',
              description: 'A useful suggestion',
              email: 'user@example.com',
              timestamp: new Timestamp(older.getTime() / 1000, 0),
            }),
          },
          {
            id: 'newer-feedback',
            data: () => ({
              title: 'Latest issue',
              timestamp: new Timestamp(newer.getTime() / 1000, 0),
            }),
          },
        ],
      });

      const feedback = await adminService.getAllFeedback();

      expect(collection).toHaveBeenCalledWith(expect.anything(), 'feedback');
      expect(feedback).toEqual([
        expect.objectContaining({
          id: 'newer-feedback',
          userId: 'anonymous',
          title: 'Latest issue',
          description: '',
          email: null,
        }),
        expect.objectContaining({ id: 'older-feedback', title: 'Older idea' }),
      ]);
    });

    test('normalizes malformed feedback so filtering and rendering stay safe', async () => {
      (getDocs as any).mockResolvedValueOnce({
        docs: [
          {
            id: 'invalid-feedback',
            data: () => ({
              userId: ['not', 'a', 'string'],
              title: 123,
              description: { message: 'not a string' },
              email: false,
              timestamp: 'not a timestamp',
            }),
          },
        ],
      });

      await expect(adminService.getAllFeedback()).resolves.toEqual([
        {
          id: 'invalid-feedback',
          userId: 'anonymous',
          title: 'Untitled feedback',
          description: '',
          email: null,
          timestamp: undefined,
        },
      ]);
    });
  });

  describe('getGrowthMetrics', () => {
    test('should calculate correct metrics', () => {
      const now = new Date();
      const twentyDaysAgo = new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000);
      const fortyDaysAgo = new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000);

      const mockUsers: any[] = [
        { uid: 'u1', lastActiveAt: now },
        { uid: 'u2', lastActiveAt: twentyDaysAgo },
        { uid: 'u3', lastActiveAt: fortyDaysAgo },
        { uid: 'u4', lastActiveAt: undefined },
      ];

      const metrics = adminService.getGrowthMetrics(mockUsers);

      expect(metrics.totalUsers).toBe(4);
      expect(metrics.activeUsers30d).toBe(2);
    });

    test('should handle empty user list', () => {
      const metrics = adminService.getGrowthMetrics([]);
      expect(metrics.totalUsers).toBe(0);
      expect(metrics.activeUsers30d).toBe(0);
    });
  });

  describe('getUserDetail', () => {
    test('combines user, vehicles, records, types, and devices', async () => {
      const now = new Date();
      (getDoc as any).mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          email: 'u1@test.com',
          displayName: 'User One',
          role: 'user',
          fcmToken: 'token-123',
          currency: 'USD',
          createdAt: new Timestamp(now.getTime() / 1000, 0),
          lastActiveAt: new Timestamp(now.getTime() / 1000, 0),
        }),
      });

      // Promise.all order: vehicles, maintenanceRecords, reminderTypes
      (getDocs as any)
        .mockResolvedValueOnce({
          docs: [
            {
              id: 'veh1',
              data: () => ({
                userId: 'u1',
                nickname: 'Civic',
                createdAt: new Timestamp(now.getTime() / 1000, 0),
                updatedAt: new Timestamp(now.getTime() / 1000, 0),
              }),
            },
          ],
        })
        .mockResolvedValueOnce({
          docs: [
            {
              id: 'rec-old',
              data: () => ({
                userId: 'u1',
                vehicleId: 'veh1',
                reminderTypeId: 'oil-change',
                odometer: 10000,
                date: new Timestamp(new Date('2024-01-01').getTime() / 1000, 0),
                createdAt: new Timestamp(now.getTime() / 1000, 0),
              }),
            },
            {
              id: 'rec-new',
              data: () => ({
                userId: 'u1',
                vehicleId: 'veh1',
                reminderTypeId: 'oil-change',
                odometer: 15000,
                date: new Timestamp(new Date('2024-06-01').getTime() / 1000, 0),
                createdAt: new Timestamp(now.getTime() / 1000, 0),
              }),
            },
          ],
        })
        .mockResolvedValueOnce({
          docs: [
            {
              id: 'custom-type',
              data: () => ({ name: 'Custom Service', icon: '🧰' }),
            },
          ],
        });

      const detail = await adminService.getUserDetail('u1');

      expect(detail.user.uid).toBe('u1');
      expect(detail.user.notificationsEnabled).toBe(true);
      expect(detail.vehicles).toHaveLength(1);
      expect(detail.vehicles[0].nickname).toBe('Civic');
      // Sorted newest first
      expect(detail.records[0].id).toBe('rec-new');
      expect(detail.records[1].id).toBe('rec-old');
      // Defaults + custom type present
      expect(detail.reminderTypes.some((t) => t.id === 'oil-change')).toBe(true);
      expect(detail.reminderTypes.some((t) => t.id === 'custom-type')).toBe(true);
    });

    test('throws when the user does not exist', async () => {
      (getDoc as any).mockResolvedValueOnce({ exists: () => false });
      await expect(adminService.getUserDetail('missing')).rejects.toThrow('User not found');
    });
  });

  describe('deletes', () => {
    test('deleteMaintenanceRecord deletes a single record', async () => {
      await adminService.deleteMaintenanceRecord('rec1');
      expect(doc).toHaveBeenCalledWith(expect.anything(), 'maintenanceRecords', 'rec1');
      expect(deleteDoc).toHaveBeenCalledTimes(1);
    });

    test('deleteVehicle cascades to its maintenance records', async () => {
      (getDocs as any).mockResolvedValueOnce({
        docs: [{ ref: 'rec-ref-1' }, { ref: 'rec-ref-2' }],
      });

      await adminService.deleteVehicle('veh1');

      // Two records + the vehicle itself
      expect(deleteDoc).toHaveBeenCalledTimes(3);
      expect(doc).toHaveBeenCalledWith(expect.anything(), 'vehicles', 'veh1');
    });
  });

  describe('email history and delivery status', () => {
    test('normalizes malformed email history records and status values', async () => {
      (getDocs as any).mockResolvedValueOnce({
        docs: [
          { id: 'email-1', data: () => ({ mode: 'test', status: 'delivered', sentAt: new Timestamp(100, 0) }) },
          { id: 'email-2', data: () => ({ mode: 'unknown', status: 'unexpected', resendId: 42 }) },
        ],
      });
      const history = await adminService.getAllEmailHistory();
      expect(history).toEqual([
        expect.objectContaining({ id: 'email-1', mode: 'test', status: 'delivered', feedbackTitle: 'Email delivery test', resendId: 'email-1', sentAt: expect.any(Date) }),
        expect.objectContaining({ id: 'email-2', mode: 'feedback', status: 'accepted', feedbackTitle: 'Feedback submission', resendId: 'email-2', sentAt: undefined }),
      ]);
    });

    test('does not request statuses for an empty email ID list', async () => {
      await expect(adminService.getEmailStatuses([])).resolves.toEqual({});
    });

    test('requests at most 50 statuses and returns the Worker response', async () => {
      vi.stubEnv('VITE_FEEDBACK_EMAIL_API_URL', 'https://mail-api.example.workers.dev');
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: vi.fn().mockResolvedValue({ statuses: { 'email-1': { status: 'delivered' } } }) });
      vi.stubGlobal('fetch', fetchMock);
      const emailIds = Array.from({ length: 55 }, (_, index) => `email-${index}`);
      await expect(adminService.getEmailStatuses(emailIds)).resolves.toEqual({ 'email-1': { status: 'delivered' } });
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).emailIds).toHaveLength(50);
    });

    test('reports endpoint errors and defaults missing status maps', async () => {
      vi.stubEnv('VITE_FEEDBACK_EMAIL_API_URL', 'https://mail-api.example.workers.dev');
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: vi.fn().mockResolvedValue({ error: 'Forbidden' }) }));
      await expect(adminService.getEmailStatuses(['email-1'])).rejects.toThrow('Forbidden');

      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: vi.fn().mockResolvedValue({}) }));
      await expect(adminService.getEmailStatuses(['email-1'])).resolves.toEqual({});
    });
  });

  describe('error reports', () => {
    test('normalizes report fields and sorts newest first', async () => {
      (getDocs as any).mockResolvedValueOnce({
        docs: [
          { id: 'old', data: () => ({ capturedAt: '2024-01-01T00:00:00.000Z', online: true }) },
          { id: 'new', data: () => ({ capturedAt: '2024-02-01T00:00:00.000Z', online: false, source: 'window.error' }) },
        ],
      });
      const reports = await adminService.getAllErrorReports();
      expect(reports.map((report) => report.id)).toEqual(['new', 'old']);
      expect(reports[0]).toEqual(expect.objectContaining({
        source: 'window.error', name: 'Error', appVersion: 'unknown', online: false, fingerprint: '',
        timestamp: new Date('2024-02-01T00:00:00.000Z'),
      }));
    });
  });

});
