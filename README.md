# D33 Prisma Decimal assertion fix

Replace `test/supplier-catalog-service-edges.spec.ts` in the project with the file in this patch.

The product-update and supplier-offer-update mocks now return `Prisma.Decimal` values, and their assertions verify the Decimal type and exact two-decimal representation. No production code, dependencies, or package manifests are changed.

After replacing the file, run:

```powershell
npm run test:supplier-catalog
npm run test:unit
npm run test:coverage
```
