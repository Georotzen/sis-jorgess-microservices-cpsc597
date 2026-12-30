import { Body, Controller, ForbiddenException, HttpCode, HttpStatus, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  RegisterUserDto,
  LoginDto,
  RefreshTokenDto,
  AssignRoleDto,
  Role,
  AuthenticatedUser,
} from '@sis/shared-dtos';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { RolesGuard } from './guards/roles.guard.js';
import { Roles } from './decorators/roles.decorator.js';

const SESSION_COOKIE = 'sis_refresh';
const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict' as const,
  path: '/identity/session',
};

function requireBrowserSession(req: Request): void {
  if (req.get('X-SIS-Session') !== '1') {
    throw new ForbiddenException('Missing browser session header');
  }
}

function getSessionToken(req: Request): string {
  const cookies = (req.headers.cookie ?? '').split(';')
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`));
  if (cookies.length !== 1) {
    throw new UnauthorizedException('Browser session is missing or invalid');
  }
  try {
    const token = decodeURIComponent(cookies[0].slice(SESSION_COOKIE.length + 1));
    if (token) return token;
  } catch {
    throw new UnauthorizedException('Browser session is missing or invalid');
  }
  throw new UnauthorizedException('Browser session is missing or invalid');
}

@Controller('identity')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * Public. No auth guard — anyone may register. The resulting account
   * is ALWAYS a student account; see AuthService.register().
   */
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  register(@Body() dto: RegisterUserDto) {
    return this.authService.register(dto);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Post('session/login')
  @HttpCode(HttpStatus.OK)
  async sessionLogin(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    requireBrowserSession(req);
    const { refreshToken, ...access } = await this.authService.login(dto);
    res.set('Cache-Control', 'no-store');
    res.cookie(SESSION_COOKIE, refreshToken, SESSION_COOKIE_OPTIONS);
    return access;
  }

  @Post('session/refresh')
  @HttpCode(HttpStatus.OK)
  async sessionRefresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    requireBrowserSession(req);
    const { refreshToken, ...access } = await this.authService.refresh({ refreshToken: getSessionToken(req) });
    res.set('Cache-Control', 'no-store');
    res.cookie(SESSION_COOKIE, refreshToken, SESSION_COOKIE_OPTIONS);
    return access;
  }

  @Post('session/logout')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async sessionLogout(
    @Req() req: Request & { user: AuthenticatedUser },
    @Res({ passthrough: true }) res: Response,
  ) {
    requireBrowserSession(req);
    await this.authService.logout({ refreshToken: getSessionToken(req) }, req.user.userId);
    res.clearCookie(SESSION_COOKIE, SESSION_COOKIE_OPTIONS);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto);
  }

  /**
   * Requires a valid access token — you must be logged in to log out.
   * This isn't just symmetry: it's what lets us take actorUserId from
   * req.user (the validated JWT) for the audit event, rather than trusting
   * whatever the client claims in the body.
   */
  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@Body() dto: RefreshTokenDto, @Req() req: { user: AuthenticatedUser }) {
    return this.authService.logout(dto, req.user.userId);
  }

  /**
   * Administrator-only. Protected at TWO layers, per the architecture's
   * "RBAC enforced at both gateway and service layers" requirement:
   *   1. The Gateway's introspection guard checks the role before this
   *      request is even routed here (services/gateway).
   *   2. JwtAuthGuard + RolesGuard check it again, independently, right
   *      here — so a Gateway misconfiguration or bypass alone is not
   *      enough to grant privilege escalation.
   */
  @Post('assign-role')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(HttpStatus.OK)
  assignRole(@Body() dto: AssignRoleDto, @Req() req: { user: AuthenticatedUser }) {
    return this.authService.assignRole(dto, req.user.userId);
  }
}
