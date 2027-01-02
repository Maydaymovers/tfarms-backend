import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';

const digest = (v: string) => createHash('sha256').update(v).digest();

/**
 * Proves the caller is the Wix backend, which is what makes the member header
 * trustworthy. Unlike the intake key this fails closed: unset means off.
 */
@Injectable()
export class SupplierKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.AGRI_SUPPLIER_KEY?.trim();
    if (!expected) throw new ServiceUnavailableException('Supplier access is not set up');
    const got = context.switchToHttp().getRequest().headers['x-agri-supplier-key'];
    if (typeof got !== 'string' || !timingSafeEqual(digest(got), digest(expected))) {
      throw new UnauthorizedException('Invalid supplier key');
    }
    return true;
  }
}
