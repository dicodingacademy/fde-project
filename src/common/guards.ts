import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { DB, type Database } from '../db/db.module';
import { admins, students } from '../db/schema';

/** Siswa login + masih terdaftar & eligible (dicek ulang tiap request agar pencabutan akses langsung berlaku). */
@Injectable()
export class StudentGuard implements CanActivate {
  constructor(@Inject(DB) private readonly db: Database) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!req.user) throw new UnauthorizedException();
    if (req.user.role !== 'student') throw new ForbiddenException('Halaman ini khusus peserta.');
    const [row] = await this.db
      .select({ id: students.id })
      .from(students)
      .where(and(eq(students.id, req.user.uid), eq(students.eligible, true)));
    if (!row) throw new ForbiddenException('Akun Anda tidak lagi terdaftar sebagai peserta yang eligible.');
    return true;
  }
}

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(@Inject(DB) private readonly db: Database) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!req.user) throw new UnauthorizedException();
    if (req.user.role !== 'admin') throw new ForbiddenException('Khusus admin.');
    const [row] = await this.db
      .select({ id: admins.id })
      .from(admins)
      .where(and(eq(admins.id, req.user.uid), eq(sql`lower(${admins.email})`, req.user.email.toLowerCase())));
    if (!row) throw new ForbiddenException('Khusus admin.');
    return true;
  }
}

/** Login dengan peran apa pun (siswa atau admin). */
@Injectable()
export class AuthenticatedGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!req.user) throw new UnauthorizedException();
    return true;
  }
}
