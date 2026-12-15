import { Module } from "@nestjs/common";
import { RequisitionsService } from "./requisitions.service.js";

@Module({
  providers: [RequisitionsService],
  exports: [RequisitionsService],
})
export class ProcurementModule {}
