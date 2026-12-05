const FIELD_LABELS: Record<string, string> = {
  email: 'Email Address',
  password: 'Password',
  currentPassword: 'Current Password',
  newPassword: 'New Password',
  fullName: 'Full Name',
  phone: 'Phone Number',
  gender: 'Gender',
  dob: 'Date of Birth',
  address: 'Address',
  role: 'Role',
  joinedDate: 'Joined Date',
  baseSalary: 'Base Salary',
  territory: ' territory',
  employeeId: 'Employee',
  workDate: 'Work Date',
  officeInTime: 'Office In Time',
  officeOutTime: 'Office Out Time',
  status: 'Status',
  leaveDate: 'Leave Date',
  reason: 'Reason',
  paidAmount: 'Paid Amount',
  previousBalance: 'Previous Balance',
  amount: 'Amount',
  action: 'Action',
  shopName: 'Shop / Company Name',
  projectName: 'Project Name',
  spokenTo: 'Spoken To',
  contactNumber: 'Contact Number',
  followUpDate: 'Follow-up Date',
  lastEnquiredDate: 'Last Enquired Date',
  clientRemark: 'Client Remark',
  assignedDate: 'Assigned Date',
  executiveId: 'Sales Executive',
  shopIds: 'Selected Shops',
  remark: 'Visit Remark',
  initialRemark: 'Initial Remark',
  clientName: 'Client / Company Name',
  clientContact: 'Client Contact',
  projectDescription: 'Project Description',
  quotedAmount: 'Quoted Amount',
  workingDays: 'Working Days',
  issuedDate: 'Issued Date',
  name: 'Project Name',
  description: 'Description',
  salesPersonName: 'Sales Person Name',
  projectAmount: 'Project Amount',
  extraAmount: 'Extra Amount',
  transactionDate: 'Payment Date',
  paymentMode: 'Payment Mode',
  referenceNumber: 'Reference Number',
  startDate: 'Start Date',
  estimatedEndDate: 'Estimated End Date',
  developerIds: 'Assigned Developers',
  section: 'Section',
  title: 'Task Title',
  priority: 'Priority',
  dueDate: 'Due Date',
  assignedTo: 'Assigned Developer',
};

function toReadableLabel(field: string): string {
  if (FIELD_LABELS[field]) return FIELD_LABELS[field].trim();
  return field
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
}

interface ElysiaErrorItem {
  path?: string;
  message?: string;
  summary?: string;
  schema?: {
    minLength?: number;
    maxLength?: number;
    minimum?: number;
    maximum?: number;
    minItems?: number;
    format?: string;
    pattern?: string;
    type?: string;
  };
}

function buildFriendlyFieldMessage(field: string, item: ElysiaErrorItem): string {
  const label = toReadableLabel(field);
  const schema = item.schema ?? {};

  if (schema.format === 'email') {
    return `${label} must be a valid email address`;
  }
  if (schema.format === 'uuid') {
    return `Please select a valid ${label}`;
  }
  if (schema.pattern === '^\\d{4}-\\d{2}-\\d{2}$') {
    return `${label} must be a valid date (YYYY-MM-DD)`;
  }
  if (typeof schema.minLength === 'number') {
    if (schema.minLength === 1) return `${label} is required`;
    return `${label} must be at least ${schema.minLength} characters`;
  }
  if (typeof schema.maxLength === 'number' && (item.message ?? '').toLowerCase().includes('length')) {
    return `${label} must be at most ${schema.maxLength} characters`;
  }
  if (typeof schema.minimum === 'number') {
    return `${label} must be at least ${schema.minimum}`;
  }
  if (typeof schema.minItems === 'number') {
    return `Please select at least ${schema.minItems} item(s) for ${label}`;
  }
  if (item.message && !item.message.startsWith('{') && !item.message.includes('Expected union value')) {
    return `${label}: ${item.message}`;
  }
  if (item.summary && !item.summary.startsWith('{')) {
    return `${label}: ${item.summary}`;
  }
  return `Invalid value for ${label}`;
}

export function formatElysiaValidationError(error: unknown): {
  message: string;
  fieldErrors: Record<string, string>;
  fields: Array<{ field: string; message: string }>;
} {
  const errObj = error as {
    all?: ElysiaErrorItem[];
    message?: string;
    path?: string;
  };

  let rawItems: ElysiaErrorItem[] = [];
  if (Array.isArray(errObj?.all) && errObj.all.length > 0) {
    rawItems = errObj.all;
  } else if (typeof errObj?.message === 'string' && errObj.message.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(errObj.message) as {
        errors?: ElysiaErrorItem[];
        property?: string;
        message?: string;
        schema?: ElysiaErrorItem['schema'];
      };
      if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
        rawItems = parsed.errors;
      } else if (parsed.property || parsed.message) {
        rawItems = [
          {
            path: parsed.property,
            message: parsed.message,
            schema: parsed.schema,
          },
        ];
      }
    } catch {
      // Fallback below
    }
  }

  const fieldErrors: Record<string, string> = {};
  const fields: Array<{ field: string; message: string }> = [];

  for (const item of rawItems) {
    const rawPath = (item.path ?? errObj?.path ?? '').replace(/^\//, '');
    const field = rawPath.split('/')[0] || 'request';
    if (!fieldErrors[field]) {
      const msg = buildFriendlyFieldMessage(field, item);
      fieldErrors[field] = msg;
      fields.push({ field, message: msg });
    }
  }

  if (fields.length === 0) {
    return {
      message: 'Please review the highlighted form fields and try again.',
      fieldErrors,
      fields,
    };
  }

  const summary =
    fields.length === 1
      ? fields[0].message
      : `${fields[0].message} (and ${fields.length - 1} more field error${fields.length > 2 ? 's' : ''})`;

  return {
    message: summary,
    fieldErrors,
    fields,
  };
}
