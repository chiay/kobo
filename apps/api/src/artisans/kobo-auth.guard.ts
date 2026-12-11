import crypto from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ArtisansService } from './artisans.service';

export const FOREMAN_ONLY_KEY = 'kobo:foreman_only';
export const ForemanOnly = () => SetMetadata(FOREMAN_ONLY_KEY, true);

export interface KoboAuthenticatedRequest extends Request {
  koboActor?: {
    actorType: 'artisan' | 'foreman';
    actorId: string;
    artisanHandle?: string;
    /** True only when identity was proven (admin token / Artisan API key).
     * Open local mode identities are claimed, not authenticated. */
    authenticated?: boolean;
  };
}

function safeTokenEquals(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

@Injectable()
export class KoboAuthGuard implements CanActivate {
  constructor(
    @Inject(ArtisansService)
    private readonly artisansService: ArtisansService,
    @Inject(Reflector)
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<KoboAuthenticatedRequest>();
    const path = req.path || '';
    if (path.endsWith('/health') || path === '/api/health') {
      return true;
    }

    const authHeader = req.header('authorization') || '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : null;
    const adminHeader = req.header('x-kobo-admin-token')?.trim() || null;
    const handleHeader = req.header('x-kobo-artisan-handle')?.trim() || null;
    const requireAuth = process.env.KOBO_REQUIRE_AUTH === 'true';
    const expectedAdminToken = requireAuth
      ? process.env.KOBO_ADMIN_TOKEN?.trim() || null
      : process.env.KOBO_ADMIN_TOKEN || 'kobo-admin-dev';
    const foremanOnly = this.reflector.getAllAndOverride<boolean>(FOREMAN_ONLY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // Check admin token first
    if (
      expectedAdminToken !== null &&
      ((adminHeader && safeTokenEquals(adminHeader, expectedAdminToken)) ||
        (bearer && !bearer.startsWith('kobo_') && safeTokenEquals(bearer, expectedAdminToken)))
    ) {
      req.koboActor = { actorType: 'foreman', actorId: 'foreman', authenticated: true };
      return true;
    }

    // Check Artisan API key if provided
    if (bearer && bearer.startsWith('kobo_')) {
      const artisan = await this.artisansService.findByApiKey(bearer);
      if (!artisan) {
        throw new UnauthorizedException('Invalid or revoked Artisan API key');
      }
      req.koboActor = {
        actorType: 'artisan',
        actorId: artisan.handle,
        artisanHandle: artisan.handle,
        authenticated: true,
      };
      // A proven Artisan identity never satisfies ForemanOnly, even when
      // KOBO_REQUIRE_AUTH is off (presenting an Artisan key opts into
      // Artisan-scoped access). Open-mode claimed handles remain a local
      // trust boundary: omitting the header yields Foreman there anyway.
      if (foremanOnly) {
        throw new ForbiddenException('Foreman credentials required for this operation');
      }
      return true;
    }

    if (requireAuth) {
      throw new UnauthorizedException(
        'Authentication required (provide Bearer kobo_... API key or X-Kobo-Admin-Token)',
      );
    }

    // Open local mode
    if (handleHeader) {
      req.koboActor = {
        actorType: 'artisan',
        actorId: handleHeader,
        artisanHandle: handleHeader,
        authenticated: false,
      };
    } else {
      req.koboActor = { actorType: 'foreman', actorId: 'foreman', authenticated: false };
    }
    return true;
  }
}
