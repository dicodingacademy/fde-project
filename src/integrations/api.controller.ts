import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { ApiKeyGuard, RequireScope } from './api-key.guard';
import { IntegrationsApiService, type ListQuery } from './api.service';

/** REST API untuk integrasi pihak luar. Dokumentasi: /docs/api (OpenAPI: /docs/api/openapi.json). */
@Controller('api/v1')
@UseGuards(ApiKeyGuard)
export class IntegrationsApiController {
  constructor(private readonly api: IntegrationsApiService) {}

  /** Identitas key yang dipakai: untuk mengecek koneksi dan scope. */
  @Get('me')
  me(@Req() req: Request) {
    const c = req.apiClient!;
    return { data: { key_name: c.name, scopes: c.scopes } };
  }

  @Get('projects')
  @RequireScope('read')
  projects(@Query() q: ListQuery, @Req() req: Request) {
    return this.api.listProjects(q, req.apiClient!.scopes.includes('contacts:read'));
  }

  @Get('projects/:id')
  @RequireScope('read')
  project(@Param('id', ParseUUIDPipe) id: string, @Query('include') include: string | undefined, @Req() req: Request) {
    return this.api.getProject(id, include, req.apiClient!.scopes.includes('contacts:read'));
  }

  @Get('allocations')
  @RequireScope('read')
  allocations(@Query() q: ListQuery) {
    return this.api.listAllocations(q);
  }

  @Get('allocations/:id')
  @RequireScope('read')
  allocation(@Param('id', ParseUUIDPipe) id: string) {
    return this.api.getAllocation(id);
  }

  @Get('students')
  @RequireScope('read')
  students(@Query() q: ListQuery) {
    return this.api.listStudents(q);
  }

  @Put('students')
  @HttpCode(200)
  @RequireScope('students:write')
  upsertStudents(@Body() body: { students?: unknown }) {
    return this.api.upsertStudents(body);
  }
}
