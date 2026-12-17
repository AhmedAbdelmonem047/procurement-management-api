import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { validateEnvironment } from "./config/env.validation.js";
import { CommonModule } from "./common/common.module.js";
import { CacheModule } from "./common/cache/cache.module.js";
import { PrismaModule } from "./prisma/prisma.module.js";
import { HealthModule } from "./health/health.module.js";
import { AuthModule } from "./modules/auth/auth.module.js";
import { UsersModule } from "./modules/users/users.module.js";
import { SuppliersModule } from "./modules/suppliers/suppliers.module.js";
import { ProductsModule } from "./modules/products/products.module.js";
import { ProcurementModule } from "./modules/procurement/procurement.module.js";
import { InventoryModule } from "./modules/inventory/inventory.module.js";
import { AuditModule } from "./modules/audit/audit.module.js";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnvironment,
    }),
    PrismaModule,
    CommonModule,
    CacheModule,
    HealthModule,
    AuthModule,
    UsersModule,
    SuppliersModule,
    ProductsModule,
    ProcurementModule,
    InventoryModule,
    AuditModule,
  ],
})
export class AppModule {}
