import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import type { Request, Response } from "express";

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null;
}

function statusCodeName(status: number): string {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return "BAD_REQUEST";
    case HttpStatus.UNAUTHORIZED:
      return "UNAUTHORIZED";
    case HttpStatus.FORBIDDEN:
      return "FORBIDDEN";
    case HttpStatus.NOT_FOUND:
      return "NOT_FOUND";
    case HttpStatus.CONFLICT:
      return "CONFLICT";
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return "UNPROCESSABLE_ENTITY";
    case HttpStatus.TOO_MANY_REQUESTS:
      return "TOO_MANY_REQUESTS";
    case HttpStatus.SERVICE_UNAVAILABLE:
      return "SERVICE_UNAVAILABLE";
    default:
      return status >= 500 ? "INTERNAL_SERVER_ERROR" : "HTTP_ERROR";
  }
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<Request>();
    const response = context.getResponse<Response>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = "INTERNAL_SERVER_ERROR";
    let message: string | string[] = "Internal server error";

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = statusCodeName(status);
      const payload = exception.getResponse();

      if (typeof payload === "string") {
        message = payload;
      } else if (isRecord(payload) && typeof payload.message === "string") {
        message = payload.message;
      } else if (isRecord(payload) && Array.isArray(payload.message)) {
        message = payload.message.filter(
          (item): item is string => typeof item === "string",
        );
      }
    } else if (isRecord(exception) && typeof exception.code === "string") {
      switch (exception.code) {
        case "P2002":
          status = HttpStatus.CONFLICT;
          code = "UNIQUE_CONSTRAINT_VIOLATION";
          message = "A record with the supplied unique value already exists";
          break;
        case "P2003":
        case "P2014":
          status = HttpStatus.CONFLICT;
          code = "RELATION_CONSTRAINT_VIOLATION";
          message = "The operation conflicts with a related record";
          break;
        case "P2025":
          status = HttpStatus.NOT_FOUND;
          code = "RECORD_NOT_FOUND";
          message = "The requested record was not found";
          break;
        case "P2000":
        case "P2004":
        case "P2006":
        case "P2007":
        case "P2011":
        case "P2012":
        case "P2013":
        case "P2023":
          status = HttpStatus.BAD_REQUEST;
          code = "INVALID_DATABASE_VALUE";
          message = "One or more supplied values are invalid";
          break;
        default:
          break;
      }
    }

    response.status(status).json({
      statusCode: status,
      error: {
        code,
        message,
      },
      timestamp: new Date().toISOString(),
      path: request.originalUrl ?? request.url,
    });
  }
}
