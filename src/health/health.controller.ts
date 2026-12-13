import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import {
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { PrismaService } from "../prisma/prisma.service.js";
import { Public } from "../common/authorization/authorization.decorators.js";

@ApiTags("health")
@Public()
@Controller("health")
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: "Check API liveness" })
  @ApiOkResponse({ description: "The API process is running." })
  getLiveness(): { status: string; service: string; timestamp: string } {
    return {
      status: "ok",
      service: "procurement-management-api",
      timestamp: new Date().toISOString(),
    };
  }

  @Get("ready")
  @ApiOperation({ summary: "Check PostgreSQL readiness" })
  @ApiOkResponse({
    description: "The API can execute a query against PostgreSQL.",
  })
  @ApiResponse({ status: 503, description: "PostgreSQL is unavailable." })
  async getReadiness(): Promise<{
    status: string;
    database: string;
    timestamp: string;
  }> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({
        status: "error",
        database: "unavailable",
        timestamp: new Date().toISOString(),
      });
    }

    return {
      status: "ok",
      database: "connected",
      timestamp: new Date().toISOString(),
    };
  }
}
