import { Module } from "@nestjs/common";
import { RequisitionsService } from "./requisitions.service.js";
import { PurchaseOrdersService } from "./purchase-orders.service.js";
import { PurchaseOrdersController } from "./purchase-orders.controller.js";
import { RequisitionsController } from "./requisitions.controller.js";

@Module({
  controllers: [PurchaseOrdersController, RequisitionsController],
  providers: [RequisitionsService, PurchaseOrdersService],
  exports: [RequisitionsService, PurchaseOrdersService],
})
export class ProcurementModule {}
