import { apiError } from '@/lib/server/api-response';

export async function POST() {
  return apiError(
    'INVALID_REQUEST',
    400,
    'POST /api/azure-voices is retired. Use the built-in Azure voice list or set the voices on the provider in the deployment configuration.',
  );
}
