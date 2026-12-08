export const SHOP_STATUSES = [
  'Not Discussed',
  'Discussed',
  'Open',
  'In Future',
  'Not Interested',
  'On Development',
  'Completed',
  'Lost',
  'Closed',
  'Already Exists',
  'Cancelled',
] as const;

export type ShopStatus = (typeof SHOP_STATUSES)[number];

export const ACTIVE_SHOP_FILTER_STATUSES = [
  'Not Discussed',
  'Discussed',
  'Open',
  'In Future',
  'Not Interested',
  'On Development',
  'Already Exists',
] as const;

export const SHOP_EDIT_STATUSES = [
  'Not Discussed',
  'Discussed',
  'Open',
  'In Future',
  'Not Interested',
  'On Development',
  'Lost',
  'Already Exists',
  'Cancelled',
] as const;

export const SALES_HISTORY_OUTCOME_STATUSES = ['Completed', 'Lost', 'Cancelled'] as const;

export const PROJECT_PAYMENT_STATUSES = ['Unpaid', 'Partially Paid', 'Fully Paid'] as const;
export type ProjectPaymentStatus = (typeof PROJECT_PAYMENT_STATUSES)[number];

export const PROJECT_STATUSES = [
  'On Hold',
  'On Development',
  'Completed',
  'Cancelled',
] as const;

export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_SECTIONS = [
  'Frontend',
  'Backend',
  'Designing',
  'Testing',
] as const;

export type ProjectSection = (typeof PROJECT_SECTIONS)[number];

export const TASK_STATUSES = [
  'Public',
  'In Process',
  'Completed',
] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['Low', 'Medium', 'High'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const ATTENDANCE_STATUSES = ['Present', 'Absent'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const LEAVE_STATUSES = ['ACTIVE', 'REVOKED'] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

export const SALARY_STATUSES = ['Paid', 'Unpaid', 'Partial'] as const;
export type SalaryStatus = (typeof SALARY_STATUSES)[number];

export const ASSIGNMENT_STATUSES = ['Pending', 'Visited', 'Carried Over'] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export const EXECUTIVE_SHOP_REVIEW_STATUSES = [
  'Pending',
  'Move to main list',
  'On Development',
  'Completed',
  'Already in my list',
] as const;
export type ExecutiveShopReviewStatus = (typeof EXECUTIVE_SHOP_REVIEW_STATUSES)[number];

export const PASSWORD_RESET_STATUSES = ['PENDING', 'RESOLVED', 'DISMISSED'] as const;
export type PasswordResetStatus = (typeof PASSWORD_RESET_STATUSES)[number];
