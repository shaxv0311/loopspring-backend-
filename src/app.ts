import { cors } from '@elysiajs/cors';
import { swagger } from '@elysiajs/swagger';
import { Elysia } from 'elysia';
import { env } from './config/env';
import { authRoutes } from './modules/auth/auth.routes';
import { healthRoutes } from './modules/health/health.routes';
import { metadataRoutes } from './modules/metadata/metadata.routes';
import { myHrRoutes } from './modules/my-hr/my-hr.routes';
import { officeRoutes } from './modules/office/office.routes';
import { projectsRoutes } from './modules/projects/projects.routes';
import { dashboardRoutes, reportsRoutes } from './modules/reports/reports.routes';
import { salesRoutes } from './modules/sales/sales.routes';
import {
  passwordResetAdminRoutes,
  settingsRoutes,
} from './modules/settings/settings.routes';
import { AppError } from './utils/errors';
import { formatElysiaValidationError } from './utils/validation-formatter';

export function createApp() {
  const apiDocs = env.NODE_ENV === 'production'
    ? new Elysia()
    : swagger({
        path: '/docs',
        documentation: {
          info: {
            title: 'LoopSpring Enterprise Management System API',
            version: '1.0.0',
            description:
              'REST API for LoopSpring Technologies & Consultancy PVT LTD (Office HR, Sales, Projects, Reports, Settings)',
          },
          tags: [
            { name: 'Auth', description: 'Authentication & session lifecycle' },
            { name: 'Office', description: 'Admin HR management' },
            { name: 'My HR', description: 'Employee self-service own records' },
            { name: 'Sales', description: 'Shops, daily assignments, visits, quotations' },
            { name: 'Projects', description: 'Projects & 4 fixed task sections' },
            { name: 'Reports', description: 'Dashboards & CSV reports' },
            { name: 'Settings', description: 'User settings & Admin password resets' },
          ],
        },
      });

  return new Elysia()
    .use(
      cors({
        origin: env.CORS_ORIGIN,
        credentials: true,
        allowedHeaders: ['Content-Type', 'Authorization'],
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      })
    )
    .use(apiDocs)
    .onAfterHandle(({ set }) => {
      set.headers['x-content-type-options'] = 'nosniff';
      set.headers['x-frame-options'] = 'DENY';
      set.headers['referrer-policy'] = 'no-referrer';
      set.headers['permissions-policy'] = 'camera=(), microphone=(), geolocation=()';
    })
    .onError(({ code, error, set }) => {
      if (error instanceof AppError) {
        set.status = error.statusCode;
        const fieldErrors = Array.isArray(error.details)
          ? Object.fromEntries(
              (error.details as Array<{ field?: string; message?: string }>)
                .filter((d) => d.field && d.message)
                .map((d) => [d.field!, d.message!])
            )
          : undefined;
        return {
          error: {
            code: error.code,
            message: error.message,
            details: error.details,
            ...(fieldErrors && Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
          },
        };
      }

      if (code === 'VALIDATION') {
        const formatted = formatElysiaValidationError(error);
        if (env.NODE_ENV !== 'production') {
          console.warn('[Validation Error]', formatted.fields);
        }
        set.status = 400;
        return {
          error: {
            code: 'VALIDATION_ERROR',
            message: formatted.message,
            details: formatted.fields,
            fieldErrors: formatted.fieldErrors,
          },
        };
      }

      if (code === 'NOT_FOUND') {
        set.status = 404;
        return {
          error: {
            code: 'NOT_FOUND',
            message: 'Endpoint not found',
          },
        };
      }

      console.error('[API Error]', error);
      set.status = 500;
      return {
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message:
            env.NODE_ENV === 'production'
              ? 'An unexpected internal error occurred'
              : error instanceof Error
                ? error.message
                : 'Internal Server Error',
        },
      };
    })
    .group('/api', (app) =>
      app
        .use(healthRoutes)
        .use(metadataRoutes)
        .use(authRoutes)
        .use(officeRoutes)
        .use(myHrRoutes)
        .use(salesRoutes)
        .use(projectsRoutes)
        .use(dashboardRoutes)
        .use(reportsRoutes)
        .use(settingsRoutes)
        .use(passwordResetAdminRoutes)
    );
}
