create schema if not exists migration_archive;
revoke all on schema migration_archive from public, anon, authenticated;
grant usage on schema migration_archive to service_role;

create table migration_archive.mongo_documents (
  source_database text not null,
  source_collection text not null,
  source_id text not null,
  document jsonb not null,
  archived_at timestamptz not null default now(),
  primary key (source_database, source_collection, source_id)
);

alter table migration_archive.mongo_documents enable row level security;
revoke all on table migration_archive.mongo_documents from public, anon, authenticated;
grant select, insert, update, delete on table migration_archive.mongo_documents to service_role;

comment on schema migration_archive is 'Private, server-only raw MongoDB migration archive.';
comment on table migration_archive.mongo_documents is 'Immutable-source snapshot documents for migration validation. Restricted to service_role.';
