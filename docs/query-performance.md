# Database Query Performance Notes

## Scope and limitation

This document records the execution-plan measurements captured after the candidate indexes from `015_query_indexes.sql` had already been created.

**A pre-index baseline was not captured.** Therefore, these results cannot be used as a genuine before-and-after comparison of index creation. No baseline values have been invented, and the indexes were not dropped or recreated to manufacture a comparison.

The two plans below compare the same query and dataset:

1. After index creation, before refreshing statistics on `purchase_order_items`.
2. After running `ANALYZE public.purchase_order_items`.

The second plan shows the effect of refreshing planner statistics, not the effect of adding indexes.

## Candidate indexes verified

The following index definitions were returned by the `pg_indexes` verification query:

| Table               | Index                                        | Definition                                          | Intended access pattern                                                                           |
| ------------------- | -------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `products`          | `idx_products_category_id`                   | B-tree on `(category_id)`                           | Filtering products by category and supporting category foreign-key lookups.                       |
| `supplier_products` | `idx_supplier_products_product_id`           | B-tree on `(product_id)`                            | Finding suppliers that offer a product and supporting product foreign-key lookups.                |
| `purchase_orders`   | `idx_purchase_orders_supplier_created_at_id` | B-tree on `(supplier_id, created_at DESC, id DESC)` | Retrieving a supplier's most recent purchase orders and supporting supplier-scoped order history. |

All three expected index names were present in `public.pg_indexes` when checked.

## Query evaluated

The query is the supplier purchase-order history query that returns each supplier's three most recent purchase orders, together with an item count, total quantity, and committed order value. The value is calculated from the historical agreed-price snapshot in `purchase_order_items.unit_price`.

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
WITH order_totals AS (
    SELECT
        po.id AS purchase_order_id,
        po.supplier_id,
        po.status,
        po.created_at,
        COUNT(poi.id) AS order_item_count,
        COALESCE(SUM(poi.quantity), 0)::BIGINT AS total_quantity,
        COALESCE(
            SUM(poi.quantity::NUMERIC * poi.unit_price),
            0::NUMERIC
        )::NUMERIC(14, 2) AS order_total
    FROM public.purchase_orders AS po
    LEFT JOIN public.purchase_order_items AS poi
        ON poi.purchase_order_id = po.id
    GROUP BY
        po.id,
        po.supplier_id,
        po.status,
        po.created_at
),
ranked_orders AS (
    SELECT
        ot.*,
        ROW_NUMBER() OVER (
            PARTITION BY ot.supplier_id
            ORDER BY ot.created_at DESC, ot.purchase_order_id DESC
        ) AS supplier_order_recency
    FROM order_totals AS ot
)
SELECT
    s.id AS supplier_id,
    s.name AS supplier_name,
    ro.purchase_order_id,
    ro.status AS order_status,
    ro.created_at AS order_created_at,
    ro.order_item_count,
    ro.total_quantity,
    ro.order_total,
    ro.supplier_order_recency
FROM ranked_orders AS ro
JOIN public.suppliers AS s
    ON s.id = ro.supplier_id
WHERE ro.supplier_order_recency <= 3
ORDER BY
    s.name,
    ro.supplier_order_recency;
```

## Measurement 1: After index creation, before ANALYZE

This plan was captured after the candidate indexes had been created and before refreshing statistics on `purchase_order_items`.

### Recorded metrics

| Metric                                |   Result |
| ------------------------------------- | -------: |
| Planning time                         | 1.144 ms |
| Execution time                        | 0.296 ms |
| Shared buffer hits                    |        3 |
| Shared buffer reads                   |        0 |
| Actual purchase orders processed      |        5 |
| Actual purchase-order items processed |        9 |
| Estimated purchase-order items        |      920 |

### Full execution plan

```text
Sort  (cost=34.69..34.71 rows=5 width=394) (actual time=0.199..0.201 rows=5.00 loops=1)
  Output: s.id, s.name, ro.purchase_order_id, ro.status, ro.created_at, ro.order_item_count, ro.total_quantity, ro.order_total, ro.supplier_order_recency
  Sort Key: s.name, ro.supplier_order_recency
  Sort Method: quicksort  Memory: 25kB
  Buffers: shared hit=3
  ->  Hash Join  (cost=23.49..34.64 rows=5 width=394) (actual time=0.173..0.177 rows=5.00 loops=1)
        Output: s.id, s.name, ro.purchase_order_id, ro.status, ro.created_at, ro.order_item_count, ro.total_quantity, ro.order_total, ro.supplier_order_recency
        Hash Cond: (s.id = ro.supplier_id)
        Buffers: shared hit=3
        ->  Seq Scan on public.suppliers s  (cost=0.00..10.80 rows=80 width=326) (actual time=0.015..0.016 rows=4.00 loops=1)
              Output: s.id, s.name, s.contact_email, s.contact_phone, s.is_active, s.created_at, s.updated_at
              Buffers: shared hit=1
        ->  Hash  (cost=23.42..23.42 rows=5 width=76) (actual time=0.149..0.151 rows=5.00 loops=1)
              Output: ro.purchase_order_id, ro.status, ro.created_at, ro.order_item_count, ro.total_quantity, ro.order_total, ro.supplier_order_recency, ro.supplier_id
              Buckets: 1024  Batches: 1  Memory Usage: 9kB
              Buffers: shared hit=2
              ->  Subquery Scan on ro  (cost=23.26..23.42 rows=5 width=76) (actual time=0.136..0.142 rows=5.00 loops=1)
                    Output: ro.purchase_order_id, ro.status, ro.created_at, ro.order_item_count, ro.total_quantity, ro.order_total, ro.supplier_order_recency, ro.supplier_id
                    Buffers: shared hit=2
                    ->  WindowAgg  (cost=23.26..23.37 rows=5 width=76) (actual time=0.135..0.140 rows=5.00 loops=1)
                          Output: ot.purchase_order_id, ot.supplier_id, ot.status, ot.created_at, ot.order_item_count, ot.total_quantity, ot.order_total, row_number() OVER w1
                          Window: w1 AS (PARTITION BY ot.supplier_id ORDER BY ot.created_at, ot.purchase_order_id ROWS UNBOUNDED PRECEDING)
                          Run Condition: (row_number() OVER w1 <= 3)
                          Storage: Memory  Maximum Storage: 17kB
                          Buffers: shared hit=2
                          ->  Sort  (cost=23.26..23.27 rows=5 width=68) (actual time=0.128..0.130 rows=5.00 loops=1)
                                Output: ot.purchase_order_id, ot.supplier_id, ot.created_at, ot.status, ot.order_item_count, ot.total_quantity, ot.order_total
                                Sort Key: ot.supplier_id, ot.created_at DESC, ot.purchase_order_id DESC
                                Sort Method: quicksort  Memory: 25kB
                                Buffers: shared hit=2
                                ->  Subquery Scan on ot  (cost=23.13..23.20 rows=5 width=68) (actual time=0.065..0.070 rows=5.00 loops=1)
                                      Output: ot.purchase_order_id, ot.supplier_id, ot.created_at, ot.status, ot.order_item_count, ot.total_quantity, ot.order_total
                                      Buffers: shared hit=2
                                      ->  HashAggregate  (cost=23.13..23.20 rows=5 width=68) (actual time=0.064..0.068 rows=5.00 loops=1)
                                            Output: po.id, po.supplier_id, po.status, po.created_at, count(poi.id), COALESCE(sum(poi.quantity), '0'::bigint), (COALESCE(sum(((poi.quantity)::numeric * poi.unit_price)), '0'::numeric))::numeric(14,2)
                                            Group Key: po.id
                                            Batches: 1  Memory Usage: 32kB
                                            Buffers: shared hit=2
                                            ->  Hash Right Join  (cost=1.11..22.78 rows=23 width=62) (actual time=0.036..0.045 rows=9.00 loops=1)
                                                  Output: po.id, po.supplier_id, po.status, po.created_at, poi.id, poi.quantity, poi.unit_price
                                                  Inner Unique: true
                                                  Hash Cond: (poi.purchase_order_id = po.id)
                                                  Buffers: shared hit=2
                                                  ->  Seq Scan on public.purchase_order_items poi  (cost=0.00..19.20 rows=920 width=36) (actual time=0.007..0.008 rows=9.00 loops=1)
                                                        Output: poi.id, poi.purchase_order_id, poi.purchase_requisition_id, poi.supplier_id, poi.product_id, poi.quantity, poi.unit_price
                                                        Buffers: shared hit=1
                                                  ->  Hash  (cost=1.05..1.05 rows=5 width=34) (actual time=0.015..0.015 rows=5.00 loops=1)
                                                        Output: po.id, po.supplier_id, po.status, po.created_at
                                                        Buckets: 1024  Batches: 1  Memory Usage: 9kB
                                                        Buffers: shared hit=1
                                                        ->  Seq Scan on public.purchase_orders po  (cost=0.00..1.05 rows=5 width=34) (actual time=0.008..0.010 rows=5.00 loops=1)
                                                              Output: po.id, po.supplier_id, po.status, po.created_at
                                                              Buffers: shared hit=1
Planning:
  Buffers: shared hit=50 read=1
Planning Time: 1.144 ms
Execution Time: 0.296 ms
```

## Statistics refresh

The following command was run between the two measurements:

```sql
ANALYZE public.purchase_order_items;
```

## Measurement 2: After ANALYZE

This plan was captured after refreshing statistics on `purchase_order_items`.

### Recorded metrics

| Metric                                |   Result |
| ------------------------------------- | -------: |
| Planning time                         | 0.882 ms |
| Execution time                        | 0.236 ms |
| Shared buffer hits                    |        3 |
| Shared buffer reads                   |        0 |
| Actual purchase orders processed      |        5 |
| Actual purchase-order items processed |        9 |
| Estimated purchase-order items        |        9 |

### Full execution plan

```text
Sort  (cost=13.95..13.96 rows=5 width=394) (actual time=0.143..0.145 rows=5.00 loops=1)
  Output: s.id, s.name, ro.purchase_order_id, ro.status, ro.created_at, ro.order_item_count, ro.total_quantity, ro.order_total, ro.supplier_order_recency
  Sort Key: s.name, ro.supplier_order_recency
  Sort Method: quicksort  Memory: 25kB
  Buffers: shared hit=3
  ->  Hash Join  (cost=2.74..13.89 rows=5 width=394) (actual time=0.106..0.109 rows=5.00 loops=1)
        Output: s.id, s.name, ro.purchase_order_id, ro.status, ro.created_at, ro.order_item_count, ro.total_quantity, ro.order_total, ro.supplier_order_recency
        Hash Cond: (s.id = ro.supplier_id)
        Buffers: shared hit=3
        ->  Seq Scan on public.suppliers s  (cost=0.00..10.80 rows=80 width=326) (actual time=0.015..0.015 rows=4.00 loops=1)
              Output: s.id, s.name, s.contact_email, s.contact_phone, s.is_active, s.created_at, s.updated_at
              Buffers: shared hit=1
        ->  Hash  (cost=2.68..2.68 rows=5 width=76) (actual time=0.086..0.087 rows=5.00 loops=1)
              Output: ro.purchase_order_id, ro.status, ro.created_at, ro.order_item_count, ro.total_quantity, ro.order_total, ro.supplier_order_recency, ro.supplier_id
              Buckets: 1024  Batches: 1  Memory Usage: 9kB
              Buffers: shared hit=2
              ->  Subquery Scan on ro  (cost=2.52..2.68 rows=5 width=76) (actual time=0.075..0.081 rows=5.00 loops=1)
                    Output: ro.purchase_order_id, ro.status, ro.created_at, ro.order_item_count, ro.total_quantity, ro.order_total, ro.supplier_order_recency, ro.supplier_id
                    Buffers: shared hit=2
                    ->  WindowAgg  (cost=2.52..2.63 rows=5 width=76) (actual time=0.074..0.080 rows=5.00 loops=1)
                          Output: ot.purchase_order_id, ot.supplier_id, ot.status, ot.created_at, ot.order_item_count, ot.total_quantity, ot.order_total, row_number() OVER w1
                          Window: w1 AS (PARTITION BY ot.supplier_id ORDER BY ot.created_at, ot.purchase_order_id ROWS UNBOUNDED PRECEDING)
                          Run Condition: (row_number() OVER w1 <= 3)
                          Storage: Memory  Maximum Storage: 17kB
                          Buffers: shared hit=2
                          ->  Sort  (cost=2.52..2.53 rows=5 width=68) (actual time=0.066..0.067 rows=5.00 loops=1)
                                Output: ot.purchase_order_id, ot.supplier_id, ot.created_at, ot.status, ot.order_item_count, ot.total_quantity, ot.order_total
                                Sort Key: ot.supplier_id, ot.created_at DESC, ot.purchase_order_id DESC
                                Sort Method: quicksort  Memory: 25kB
                                Buffers: shared hit=2
                                ->  Subquery Scan on ot  (cost=2.38..2.46 rows=5 width=68) (actual time=0.053..0.057 rows=5.00 loops=1)
                                      Output: ot.purchase_order_id, ot.supplier_id, ot.created_at, ot.status, ot.order_item_count, ot.total_quantity, ot.order_total
                                      Buffers: shared hit=2
                                      ->  HashAggregate  (cost=2.38..2.46 rows=5 width=68) (actual time=0.052..0.056 rows=5.00 loops=1)
                                            Output: po.id, po.supplier_id, po.status, po.created_at, count(poi.id), COALESCE(sum(poi.quantity), '0'::bigint), (COALESCE(sum(((poi.quantity)::numeric * poi.unit_price)), '0'::numeric))::numeric(14,2)
                                            Group Key: po.id
                                            Batches: 1  Memory Usage: 32kB
                                            Buffers: shared hit=2
                                            ->  Hash Right Join  (cost=1.11..2.25 rows=9 width=51) (actual time=0.025..0.033 rows=9.00 loops=1)
                                                  Output: po.id, po.supplier_id, po.status, po.created_at, poi.id, poi.quantity, poi.unit_price
                                                  Inner Unique: true
                                                  Hash Cond: (poi.purchase_order_id = po.id)
                                                  Buffers: shared hit=2
                                                  ->  Seq Scan on public.purchase_order_items poi  (cost=0.00..1.09 rows=9 width=25) (actual time=0.004..0.005 rows=9.00 loops=1)
                                                        Output: poi.id, poi.purchase_order_id, poi.purchase_requisition_id, poi.supplier_id, poi.product_id, poi.quantity, poi.unit_price
                                                        Buffers: shared hit=1
                                                  ->  Hash  (cost=1.05..1.05 rows=5 width=34) (actual time=0.015..0.016 rows=5.00 loops=1)
                                                        Output: po.id, po.supplier_id, po.status, po.created_at
                                                        Buckets: 1024  Batches: 1  Memory Usage: 9kB
                                                        Buffers: shared hit=1
                                                        ->  Seq Scan on public.purchase_orders po  (cost=0.00..1.05 rows=5 width=34) (actual time=0.008..0.009 rows=5.00 loops=1)
                                                              Output: po.id, po.supplier_id, po.status, po.created_at
                                                              Buffers: shared hit=1
Planning:
  Buffers: shared hit=57
Planning Time: 0.882 ms
Execution Time: 0.236 ms
```

## Comparison and observations

| Metric                                | After indexes, before ANALYZE | After ANALYZE | Interpretation                                                                                            |
| ------------------------------------- | ----------------------------: | ------------: | --------------------------------------------------------------------------------------------------------- |
| Planning time                         |                      1.144 ms |      0.882 ms | Planner work was lower in the second measurement; this alone does not establish an index benefit.         |
| Execution time                        |                      0.296 ms |      0.236 ms | A 0.060 ms difference on a tiny dataset; not sufficient evidence of a meaningful performance improvement. |
| Estimated `purchase_order_items` rows |                           920 |             9 | The refreshed statistics corrected the row estimate to match the actual 9 rows.                           |
| Actual `purchase_order_items` rows    |                             9 |             9 | The underlying data processed by the query did not change.                                                |
| Shared buffer hits                    |                             3 |             3 | Both executions found the required pages in shared buffers.                                               |
| Shared buffer reads                   |                             0 |             0 | Neither execution required a shared-buffer read from storage.                                             |

### Interpretation

- The most significant change is the corrected estimate for `purchase_order_items`: 920 estimated rows before `ANALYZE`, compared with 9 estimated and 9 actual rows afterward.
- Both plans use sequential scans for `suppliers`, `purchase_orders`, and `purchase_order_items`.
- Sequential scans are reasonable for the current small dataset: 4 suppliers, 5 purchase orders, and 9 purchase-order items.
- The purchase-order query first joins and aggregates the order items, then applies a window function to rank orders per supplier. This query shape and the small number of rows do not require PostgreSQL to use the supplier/date index.
- The query does not exercise the product-category or supplier-product-by-product access patterns targeted by the other two candidate indexes.
- The plans show that PostgreSQL selected inexpensive plans for the current data volume. They do not prove that the indexes are ineffective, nor do they demonstrate that the indexes improved this query.
- The timing difference between the two runs is very small and should not be treated as a reliable benchmark. Cache state, planning conditions, and measurement overhead can affect sub-millisecond results.

## Follow-up performance testing

A meaningful index comparison requires a baseline captured before index creation and representative data volumes. Since that baseline was missed, this task records the limitation rather than reconstructing or fabricating pre-index results.

For future evaluation:

1. Use a larger, representative test dataset.
2. Run `ANALYZE` after loading or substantially changing test data.
3. Capture `EXPLAIN (ANALYZE, BUFFERS)` for representative queries that filter products by `category_id`, find suppliers by `supplier_products.product_id`, and retrieve recent purchase orders by `supplier_id`.
4. For future index changes, capture plans before creating candidate indexes and again afterward using the same data, query, and comparable database conditions.
5. Retain indexes only when they support actual query patterns or foreign-key access needs; account for their storage and write-maintenance costs.

## Supplier purchase-order history results

The post-index execution plans and observations have been recorded. The candidate indexes were verified as present. A valid pre-index versus post-index performance comparison could not be completed because no pre-index execution plan was saved. This limitation is explicitly documented; no performance gain from index creation is claimed.
