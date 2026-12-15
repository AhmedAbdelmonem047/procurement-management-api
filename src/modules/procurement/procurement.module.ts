import { Module } from "@nestjs/common";
import { RequisitionsService } from "./requisitions.service.js";
import { PurchaseOrdersService } from "./purchase-orders.service.js";

@Module({
  providers: [RequisitionsService, PurchaseOrdersService],
  exports: [RequisitionsService, PurchaseOrdersService],
})
export class ProcurementModule {}
