import { describe, expect, it, jest } from '@jest/globals';
import { AuditEventType, RegisterUserDto, Role } from '@sis/shared-dtos';
import { AuditPublisherService } from '../src/audit/audit-publisher.service';
import { AuthService } from '../src/auth/auth.service';
import { KeycloakClient } from '../src/auth/keycloak-admin.client';
import { UsersService } from '../src/users/users.service';

describe('AuthService registration', () => {
  const dto: RegisterUserDto = {
    email: 'student@example.com',
    fullName: 'Taylor Student',
    password: 'StrongPassword123!',
  };

  it('always assigns the student role and records the new local user', async () => {
    const createdAt = new Date('2026-01-02T03:04:05.000Z');
    const keycloak = {
      createUser: jest.fn(
        async (_params: Parameters<KeycloakClient['createUser']>[0]) => ({ id: 'user-1' }),
      ),
    } as unknown as KeycloakClient;
    const users = {
      createLocalRecord: jest.fn(
        async (_params: Parameters<UsersService['createLocalRecord']>[0]) => ({
          id: 'user-1',
          email: dto.email,
          fullName: dto.fullName,
          isActive: true,
          createdAt,
        }),
      ),
    } as unknown as UsersService;
    const audit = {
      publish: jest.fn(async (..._args: unknown[]) => undefined),
    } as unknown as AuditPublisherService;
    const service = new AuthService(keycloak, users, audit);

    const result = await service.register(dto);

    expect(keycloak.createUser).toHaveBeenCalledWith({
      email: dto.email,
      fullName: dto.fullName,
      password: dto.password,
      role: Role.STUDENT,
    });
    expect(users.createLocalRecord).toHaveBeenCalledWith({
      id: 'user-1',
      email: dto.email,
      fullName: dto.fullName,
    });
    expect(audit.publish).toHaveBeenCalledWith(AuditEventType.ROLE_ASSIGNED, {
      actorUserId: 'user-1',
      subjectUserId: 'user-1',
      metadata: { role: Role.STUDENT, via: 'self-registration' },
    });
    expect(result).toEqual({
      id: 'user-1',
      email: dto.email,
      fullName: dto.fullName,
      roles: [Role.STUDENT],
      isActive: true,
      createdAt: createdAt.toISOString(),
    });
  });

  it('deletes the Keycloak user if local record creation fails', async () => {
    const creationError = new Error('database unavailable');
    const keycloak = {
      createUser: jest.fn(
        async (_params: Parameters<KeycloakClient['createUser']>[0]) => ({ id: 'user-1' }),
      ),
      deleteUser: jest.fn(async (_userId: string) => undefined),
    } as unknown as KeycloakClient;
    const users = {
      createLocalRecord: jest.fn(
        async (_params: Parameters<UsersService['createLocalRecord']>[0]) => {
          throw creationError;
        },
      ),
    } as unknown as UsersService;
    const audit = {
      publish: jest.fn(async (..._args: unknown[]) => undefined),
    } as unknown as AuditPublisherService;
    const service = new AuthService(keycloak, users, audit);

    await expect(service.register(dto)).rejects.toBe(creationError);

    expect(keycloak.deleteUser).toHaveBeenCalledWith('user-1');
    expect(audit.publish).not.toHaveBeenCalled();
  });
});
