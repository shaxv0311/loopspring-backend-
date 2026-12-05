export const CacheKeys = {
  refreshToken: (userId: string, sessionId: string) => `rt:${userId}:${sessionId}`,
  revokedUserBefore: (userId: string) => `revoked_before:${userId}`,
  revokedSession: (sessionId: string) => `revoked_session:${sessionId}`,
  loginRateLimit: (ip: string, email: string) => `rl:login:${ip}:${email.toLowerCase()}`,
  dashboardAdmin: () => 'kpi:admin',
  dashboardSalesManager: () => 'kpi:sales-manager',
  dashboardSalesExecutive: (empId: string) => `kpi:sales-exec:${empId}`,
  dashboardDeveloper: (empId: string) => `kpi:dev:${empId}`,
  dailyRolloverLock: (dateStr: string) => `lock:daily-rollover:${dateStr}`,
};
