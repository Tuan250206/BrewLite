import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Request } from 'express';

type StaffRequest = Request & {
  user: { role: string };
};

@Injectable()
export class StaffAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<StaffRequest>();
    if (request.user.role !== 'STAFF') {
      throw new ForbiddenException('Staff access required');
    }
    return true;
  }
}
