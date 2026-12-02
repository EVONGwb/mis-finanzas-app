# Migracion a Supabase

## Estado actual

- El frontend sigue en Vercel y la API de produccion sigue en Render.
- MongoDB Atlas sigue siendo el origen activo y no se ha modificado ni borrado.
- Se creo el proyecto Supabase independiente `MIS_FINANZAS` en `eu-west-3`: https://supabase.com/dashboard/project/qrrbzckfrzghxaygwouo
- El esquema inicial esta versionado en `supabase/schema.sql` y `supabase/migrations/`.
- La base destino tiene 22 tablas de aplicacion y 3 tablas privadas de migracion. RLS esta activado en las 25; `anon` y `authenticated` no tienen permisos de esquema ni de tabla. El backend debe usar credenciales solo de servidor.
- Gastos y banco siguen siendo manuales. No se crearon integraciones bancarias ni tablas de tarjetas.

## Origen y carga inicial

El origen identificado en la configuracion local es Atlas, proyecto `PLANTILLA_BASE`, cluster `Cluster0`, base `mis_finanzas_db`. El inventario confirmo 18 colecciones y 15 documentos con datos:

| Coleccion | Documentos |
| --- | ---: |
| `users` | 7 |
| `companies` | 1 |
| `homes` | 3 |
| `incomes` | 2 |
| `expenses` | 2 |
| Las otras 13 colecciones | 0 |

Los documentos originales se conservaron en `migration_private.source_documents`; los datos activos tambien se convirtieron a tablas relacionales conservando los ObjectId como texto. La comparacion posterior dio los mismos recuentos: 7 usuarios, 1 empresa, 3 hogares, 3 membresias, 2 ingresos y 2 gastos. Los totales coinciden: ingresos 2.500 y gastos 35, en la moneda guardada por la aplicacion. No se detectaron referencias huerfanas.

La tabla de cobros por nomina (`income_receipts`) existe en el esquema porque el codigo la modela, pero Atlas no tiene esa coleccion actualmente. `work_entries` y `bank_movements` estan vacias en la base activa.

## Horas recuperables

La base auxiliar Atlas `test` conservaba 215 jornadas que suman 1.734,75 horas, fechadas entre el 2 de enero y el 9 de octubre de 2026. El propietario coincide por correo con una cuenta activa, y las empresas y referencias de las jornadas son consistentes dentro de esa copia; los ObjectId son distintos de los de la base activa.

Se archivaron y restauraron en Supabase las 215 jornadas y sus 2 empresas en el lote separado `atlas_hours_recovery_candidate_2026_12_01`, remapeando el propietario a la cuenta activa. La verificacion dio 215 jornadas, 1.734,75 horas, una empresa usada, 2 empresas asociadas y cero referencias huerfanas. La base activa de Mongo sigue sin cambios; estos datos solo apareceran en la aplicacion cuando se complete y pruebe el cambio de API.

## Trabajo pendiente antes del cambio de produccion

1. Las rutas Express de auth, usuarios/admin, auditoria, horas/cobros, gastos, banco, gastos mensuales, hogar, prestamos, resumen y facturacion tienen port en `supabase/functions/api/`. La Edge Function `api` esta desplegada y activa (version 1) en Supabase.
2. Se preserva el JWT HS256 propio y la cookie `mf_session`; la API verifica propiedad/rol en servidor. Las tablas expuestas mantienen RLS y el cliente de navegador nunca usa clave secreta.
3. La migracion remota `20261202012150_bank_financial_atomic_ops` esta aplicada. Instala operaciones atomicas para cierres/reset de banco, gastos/cobros y confirmaciones de gastos mensuales; agrega movimientos relacionados unicos y rate limit global y de consultas publicas persistente.
4. Los secretos de runtime necesarios (`CORS_ORIGINS`, `FRONTEND_URL`, `GOOGLE_CLIENT_ID`, `JWT_SECRET` y las tres variables de Stripe) estan configurados en Supabase sin modificar los secretos de Render.
5. Pruebas remotas completadas: API health con consulta a Postgres (200), sesion anonima (200), preflight CORS para `www.misfinanzas.es` (204), rechazo de login y webhook invalidos (401/400), rutas protegidas sin sesion (401), y validacion de codigos publicos invalidos (400). RPC de rate limit, gasto y cobro pasaron con rollback. Una prueba HTTP autenticada temporal no pudo completarse por una incidencia DNS transitoria; el usuario de prueba fue eliminado y se verifico que no quedara.
6. La reconciliacion actual de Atlas `mis_finanzas_db` confirma 15/15 documentos importados, IDs iguales, `updatedAt` igual en users/companies/homes/incomes/expenses, totales de ingresos y gastos coincidentes y cero referencias huerfanas. La base auxiliar `test` aporta el lote separado de 215 jornadas recuperadas; no se mezclaran a ciegas otros datos de prueba asociados a cuentas reales.
7. El endpoint de produccion en `frontend/.env.production` y el fallback de `frontend/src/lib/api.js` ya apuntan a Supabase. El valor de `VITE_API_BASE` en Vercel sigue pendiente de cambio, por lo que la web publicada continua usando Render hasta hacer el corte.
8. Antes de promover el endpoint: compilar y validar la app, configurar Vercel con el endpoint Supabase, cambiar el endpoint del webhook de Stripe, probar login Google y flujos autenticados en una vista previa, y dejar listo el rollback. Despues congelar escrituras, comprobar delta una vez mas y promover.
9. Render y Mongo siguen activos como origen operativo y rollback; no se han apagado ni cambiado.

La Edge Function ya esta desplegada, pero aun no se ha cambiado Vercel ni el webhook de Stripe, no se ha cortado produccion y no se ha apagado Render ni MongoDB.

## Aviso de secretos

`backend/.env.save` contenia campos de URI MongoDB y JWT y estaba versionado. Se retiro del indice de Git sin borrar el archivo local y se anadio a `.gitignore`. Esto no limpia el historial remoto: la URI MongoDB y el secreto JWT deben rotarse; las claves de Stripe que se compartieron anteriormente tambien deben considerarse expuestas y rotarse. No publicar un commit con valores secretos.
