import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { StaffAuthGuard } from './staff-auth.guard';

describe('StaffAuthGuard', () => {
  const guard = new StaffAuthGuard();

  const createContext = (role: string) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ user: { role } }),
      }),
    }) as ExecutionContext;

  it('allows staff accounts', () => {
    expect(guard.canActivate(createContext('STAFF'))).toBe(true);
  });

  it('rejects customers', () => {
    expect(() => guard.canActivate(createContext('CUSTOMER'))).toThrow(
      ForbiddenException,
    );
  });
});
