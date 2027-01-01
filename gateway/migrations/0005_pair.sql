-- The data file that a new Thing sent last, docs/hosting.md#the-four-states. It is the part of the public name that a Parquet file and its File Item
-- share, such as year=2026/month=12/day=24/data_2300. So the first allowance never ends between the two.
ALTER TABLE things ADD COLUMN pair TEXT CHECK (length(pair) BETWEEN 1 AND 64);
