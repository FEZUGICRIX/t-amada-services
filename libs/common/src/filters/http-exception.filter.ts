import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { ErrorResponseDto } from './error-response.dto';

type HttpExceptionLike = {
  getStatus(): number;
  getResponse(): string | object;
  name: string;
  message: string;
};

function isHttpExceptionLike(exception: unknown): exception is HttpExceptionLike {
  return (
    exception instanceof HttpException ||
    (typeof exception === 'object' &&
      exception !== null &&
      typeof (exception as HttpExceptionLike).getStatus === 'function' &&
      typeof (exception as HttpExceptionLike).getResponse === 'function')
  );
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const isHttpException = isHttpExceptionLike(exception);
    const status = isHttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

    let message: string | string[] = 'Internal server error';
    let error = 'Internal Server Error';

    if (isHttpException) {
      const res = exception.getResponse();
      if (typeof res === 'string') {
        message = res;
        error = exception.name;
      } else if (typeof res === 'object' && res !== null) {
        const body = res as Record<string, unknown>;
        message = (body.message as string | string[]) || exception.message;
        error = (body.error as string) || exception.name;
      }
    } else {
      const err = exception instanceof Error ? exception : new Error(String(exception));
      this.logger.error(`Unhandled error: ${err.message}`, err.stack);
    }

    const errorResponse: ErrorResponseDto = {
      success: false,
      statusCode: status,
      message,
      error,
      timestamp: new Date().toISOString(),
      path: request?.url ?? '',
    };

    response.status(status).json(errorResponse);
  }
}
