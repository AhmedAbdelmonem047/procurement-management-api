import { Module } from "@nestjs/common";
import { SuppliersController } from "./suppliers.controller.js";
import { SupplierProductsController } from "./supplier-products.controller.js";
import { SuppliersService } from "./suppliers.service.js";
import { SupplierProductsService } from "./supplier-products.service.js";

@Module({
  controllers: [SuppliersController, SupplierProductsController],
  providers: [SuppliersService, SupplierProductsService],
})
export class SuppliersModule {}
