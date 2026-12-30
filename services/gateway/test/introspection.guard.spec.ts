import { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { describe, expect, it, jest } from "@jest/globals";
import { AuthenticatedUser, Role } from "@sis/shared-dtos";
import { UnauthenticatedException } from "@sis/shared-errors";
import { IntrospectionGuard } from "../src/auth/guards/introspection.guard";
import { IntrospectionService } from "../src/auth/introspection.service";
import { IS_PUBLIC_KEY } from "../src/auth/decorators/public.decorator";
import { ProxyController } from "../src/proxy/proxy.controller";

function createContext(request: {
  headers: Record<string, string | undefined>;
  user?: AuthenticatedUser;
}): ExecutionContext {
  return {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe("IntrospectionGuard", () => {
  it("only exposes browser login and refresh without authentication", () => {
    const reflector = new Reflector();
    expect(reflector.get(IS_PUBLIC_KEY, ProxyController.prototype.identitySessionLogin)).toBe(true);
    expect(reflector.get(IS_PUBLIC_KEY, ProxyController.prototype.identitySessionRefresh)).toBe(true);
    expect(reflector.get(IS_PUBLIC_KEY, ProxyController.prototype.identity)).toBeUndefined();
  });

  it("allows public routes without introspecting a token", async () => {
    const getAllAndOverride = jest.fn().mockReturnValue(true);
    const reflector = { getAllAndOverride } as unknown as Reflector;
    const introspection = {
      introspect: jest.fn(),
    } as unknown as IntrospectionService;
    const guard = new IntrospectionGuard(introspection, reflector);

    await expect(
      guard.canActivate(createContext({ headers: {} })),
    ).resolves.toBe(true);

    expect(introspection.introspect).not.toHaveBeenCalled();
  });

  it("rejects requests without a Bearer token", async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const introspection = {
      introspect: jest.fn(),
    } as unknown as IntrospectionService;
    const guard = new IntrospectionGuard(introspection, reflector);

    await expect(
      guard.canActivate(createContext({ headers: {} })),
    ).rejects.toBeInstanceOf(UnauthenticatedException);

    expect(introspection.introspect).not.toHaveBeenCalled();
  });

  it("attaches the introspected user to an authenticated request", async () => {
    const user: AuthenticatedUser = {
      userId: "student-1",
      username: "student",
      email: "student@example.com",
      roles: [Role.STUDENT],
    };
    const getAllAndOverride = jest.fn().mockReturnValue(false);
    const reflector = { getAllAndOverride } as unknown as Reflector;
    const introspection = {
      introspect: jest.fn(async (_token: string) => user),
    } as unknown as IntrospectionService;
    const guard = new IntrospectionGuard(introspection, reflector);
    const request = { headers: { authorization: "Bearer access-token" } };

    await expect(guard.canActivate(createContext(request))).resolves.toBe(true);

    expect(introspection.introspect).toHaveBeenCalledWith("access-token");
    expect(request).toHaveProperty("user", user);
  });
});
