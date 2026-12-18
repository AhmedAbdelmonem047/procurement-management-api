import "reflect-metadata";
import { Test } from "@nestjs/testing";
import type { Provider, Type } from "@nestjs/common";
import { PrismaService } from "../../src/prisma/prisma.service.js";

/** Tokens supported by Nest's explicit factory-provider injection. */
type DependencyToken = Type<unknown> | string | symbol;

/**
 * Resolve a service through Nest's real TestingModule while replacing
 * infrastructure dependencies with test doubles at the service boundary.
 *
 * The explicit factory and inject list are intentional: the current Node test
 * runner uses esbuild through tsx, which does not emit TypeScript's
 * design:paramtypes metadata. Explicit tokens keep these tests deterministic.
 */
export async function createTestingService<T>(
  serviceType: Type<T>,
  dependencyOverrides: Provider[],
  dependencyTokens: DependencyToken[],
): Promise<T> {
  const testingModule = await Test.createTestingModule({
    providers: [
      ...dependencyOverrides,
      {
        provide: serviceType,
        useFactory: (...dependencies: unknown[]) =>
          Reflect.construct(serviceType, dependencies) as T,
        inject: dependencyTokens,
      },
    ],
  }).compile();

  return testingModule.get(serviceType);
}

/** Convenience factory for Prisma-backed service tests. */
export async function createPrismaTestingService<T>(
  serviceType: Type<T>,
  prismaMock: PrismaService,
): Promise<T> {
  return createTestingService(
    serviceType,
    [{ provide: PrismaService, useValue: prismaMock }],
    [PrismaService],
  );
}
