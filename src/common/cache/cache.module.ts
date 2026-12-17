import { Global, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CatalogCacheService } from "./catalog-cache.service.js";
import { RedisCacheService } from "./redis-cache.service.js";

@Global()
@Module({
  providers: [
    {
      provide: RedisCacheService,
      useFactory: (configService: ConfigService) =>
        new RedisCacheService(configService),
      inject: [ConfigService],
    },
    CatalogCacheService,
  ],
  exports: [RedisCacheService, CatalogCacheService],
})
export class CacheModule {}
