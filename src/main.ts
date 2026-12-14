import { ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module.js";
import { ApiExceptionFilter } from "./common/filters/api-exception.filter.js";
import { BigIntSerializerInterceptor } from "./common/interceptors/bigint-serializer.interceptor.js";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalInterceptors(new BigIntSerializerInterceptor());

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
      transformOptions: {
        enableImplicitConversion: false,
      },
    }),
  );

  const configService = app.get(ConfigService);

  // Swagger UI and its JSON document are intentionally not exposed in production.
  if (configService.get<string>("NODE_ENV") !== "production") {
    const swaggerConfig = new DocumentBuilder()
      .setTitle("Procurement Management API")
      .setDescription("REST API for an organization's procurement workflow.")
      .setVersion("0.1.0")
      .addBearerAuth()
      .build();

    const openApiDocument = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup("docs", app, openApiDocument);
  }

  const port = configService.get<number>("PORT", 3000);

  await app.listen(port, "0.0.0.0");
}

void bootstrap();
