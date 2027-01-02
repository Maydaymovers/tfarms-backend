import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';

const digest = (v: string) => createHash('sha256').update(v).digest();

/**
 * Shared secret between the Wix backend and the rental request route. With
 * AGRI_INTAKE_KEY unset the route stays public, so deploying changes nothing.
 */
@Injectable()
export class IntakeKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.AGRI_INTAKE_KEY?.trim();
    if (!expected) return true;
    const got = context.switchToHttp().getRequest().headers['x-agri-intake-key'];
    if (typeof got !== 'string' || !timingSafeEqual(digest(got), digest(expected))) {
      throw new UnauthorizedException('Invalid intake key');
    }
    return true;
  }
}
