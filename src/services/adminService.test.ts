import { vi, describe, test, expect, beforeEach } from 'vitest';
import { adminService } from './adminService';
import { collection, getDocs, Timestamp } from 'firebase/firestore';

vi.mock('./firebase', () => ({
  db: {}
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  getDocs: vi.fn(),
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
  }
}));

describe('adminService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

      const u1 = users.find(u => u.uid === 'user1');
      expect(u1?.vehicleCount).toBe(2);
      expect(u1?.maintenanceRecordCount).toBe(1);
      expect(u1?.role).toBe('admin');

      const u2 = users.find(u => u.uid === 'user2');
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
});
