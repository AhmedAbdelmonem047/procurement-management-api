import { Module } from "@nestjs/common";
import { RequisitionsService } from "./requisitions.service.js";
import { PurchaseOrdersService } from "./purchase-orders.service.js";
import { PurchaseOrdersController } from "./purchase-orders.controller.js";

@Module({
  controllers: [PurchaseOrdersController],
  providers: [RequisitionsService, PurchaseOrdersService],
  exports: [RequisitionsService, PurchaseOrdersService],
})
export class ProcurementModule {}
