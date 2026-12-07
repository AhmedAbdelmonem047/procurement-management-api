# Procurement Management API

A backend API for managing an organization's procurement workflow, from supplier and product records through purchase requests, purchase orders, approvals, and goods receipt.

> **Project status:** Initial repository bootstrap. The domain and database direction are documented here; the application implementation and runnable setup will be added in the upcoming project tasks.

## Planned capabilities

- Manage users and access through role-based permissions.
- Maintain suppliers, supplier contacts, product categories, and products.
- Create and track purchase requisitions and purchase orders.
- Support approval workflows and goods receiving.
- Record inventory movements and auditable business changes.

## Planned technology stack

- **Runtime and framework:** Node.js, TypeScript, NestJS
- **Database and ORM:** PostgreSQL, Prisma
- **Caching:** Redis, where it supports a defined use case
- **Security:** JWT authentication and role/permission-based authorization
- **Quality:** Automated unit, integration, and end-to-end tests

These are the target technologies, not a claim that they are already implemented.

## Architecture direction

The initial design is a modular monolith. Planned NestJS modules include `auth`, `users`, `suppliers`, `products`, `procurement`, `inventory`, `audit`, and `common`.

## Database design

See [`docs/database-design.md`](docs/database-design.md) for the initial relational model, key relationships, and integrity rules. The first SQL exercise focuses on `users`, `suppliers`, `categories`, and `products`; the wider procurement model will be added incrementally.

## Project setup

Application setup instructions will be added when the NestJS application, Prisma configuration, and local PostgreSQL environment are introduced. Until then, this repository contains the project overview and initial database-design note.

## Documentation

- [Initial database design](docs/database-design.md)

## Scope and design notes

The database schema and workflows are expected to evolve as requirements and tests are implemented. Any non-trivial schema change should be represented by a new migration; an already-applied migration should not be edited in place.
