# Migracion a Supabase

## Estado actual

- El frontend sigue en Vercel y la API de produccion sigue en Render.
- MongoDB Atlas sigue siendo el origen activo y no se ha modificado ni borrado.
- Se creo el proyecto Supabase independiente `MIS_FINANZAS` en `eu-west-3`: https://supabase.com/dashboard/project/qrrbzckfrzghxaygwouo
- El esquema inicial esta versionado en `supabase/schema.sql` y `supabase/migrations/`.
- La base destino tiene 22 tablas de aplicacion y 3 tablas privadas de migracion. RLS esta activado en las 25; `anon` y `authenticated` no tienen permisos de esquema ni de tabla. El backend debe usar credenciales solo de servidor.
- Gastos y banco siguen siendo manuales. No se crearon integraciones bancarias ni tablas de tarjetas.

## Origen y carga inicial

El origen identificado en la configuracion local es Atlas, proyecto `PLANTILLA_BASE`, cluster `Cluster0`, base `mis_finanzas_db`. La carga inicial de esa base confirmo 18 colecciones y 15 documentos con datos:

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

## Inventario adicional de la base auxiliar

Una revision posterior de `test` encontro 21 colecciones y 13 usuarios. Cinco cuentas se pudieron relacionar con usuarios existentes de Supabase. Se archivaron 45 documentos candidatos en el lote `atlas_test_supplemental_2026_12_02`; 43 se importaron y dos permanecen pendientes, con sus documentos originales intactos en el archivo privado. El lote esta marcado `completed_with_errors`, con 45 archivados, 43 importados, 2 pendientes y 0 rechazados.

La importacion adicional incorporo 2 empresas que faltaban, 1 cobro, 2 creditos con 8 pagos, 8 deudas con 13 pagos, 3 plantillas, 2 movimientos bancarios, 1 instancia mensual, 4 hogares nuevos, 7 compras, 1 producto, 6 articulos de compra, 1 solicitud y 2 registros de auditoria. Combinados con la carga base y la recuperacion horaria, la verificacion actual devuelve 7 usuarios, 5 empresas, 215 jornadas (1.734,75 horas), 1 cobro, 2 creditos/8 pagos, 8 deudas/13 pagos, 3 plantillas, 2 movimientos, 1 instancia, 7 hogares/8 membresias, 1 producto, 7 compras, 6 articulos de lista, 1 solicitud y 2 logs de auditoria. Los ocho chequeos de referencias huerfanas dieron cero.

Dos registros no se trasladaron a tablas activas: un producto tiene stock `-4`, incompatible con la regla de integridad `stock >= 0`, y una solicitud de hogar referencia una cuenta que no existe entre los usuarios vinculados. Ambos documentos permanecen archivados en `migration_private.source_documents`, junto con el lote y su traza; no se debilito la restriccion ni se invento una cuenta para forzarlos. Atlas sigue intacto y conectado. La inclusion final de estos dos elementos requiere corregir el dato de origen o confirmar su tratamiento.

## API y entorno de prueba

1. Las rutas Express de auth, usuarios/admin, auditoria, horas/cobros, gastos, banco, gastos mensuales, hogar, prestamos, resumen y facturacion tienen port en `supabase/functions/api/`. La Edge Function `api` esta activa en version 6. Se corrigio el formato de filtros PostgREST: las comillas alrededor de todos los valores impedían localizar usuarios y registros por ID.
2. Se preserva el JWT HS256 propio y la cookie `mf_session`; la API verifica propiedad/rol en servidor. Las tablas expuestas mantienen RLS y el cliente de navegador nunca usa clave secreta.
3. La migracion remota `20261202012150_bank_financial_atomic_ops` esta aplicada. Instala operaciones atomicas para cierres/reset de banco, gastos/cobros y confirmaciones de gastos mensuales; agrega movimientos relacionados unicos y rate limit global y de consultas publicas persistente.
4. Los secretos de runtime necesarios (`CORS_ORIGINS`, `FRONTEND_URL`, `GOOGLE_CLIENT_ID`, `JWT_SECRET` y las variables de Stripe existentes) estan configurados en Supabase sin modificar los secretos de Render. `STRIPE_WEBHOOK_SECRET` corresponde ahora al destino Stripe de pruebas; el secreto live se separara como `STRIPE_WEBHOOK_SECRET_LIVE`.
5. Verificado en red: API health con Postgres (200), sesion anonima (200), CORS de produccion `www.misfinanzas.es` (204), CORS del preview `mis-finanzas-app-git-codex-supabase-migration-hgfon.vercel.app` (204), rechazo de webhook invalido (400), rutas protegidas sin sesion (401), y codigos publicos invalidos (400). La autenticacion sintetica completa (`/auth/login` y `/auth/me`) y los flujos API de empresas, horas, ingresos, gastos, cobros, Banco, deudas, creditos, pagos, historial publico y hogar (inventario/lista de compra) pasaron contra Supabase. Tambien se verifico que un usuario no admin recibe 403 en la ruta de administracion. El smoke test creo y elimino registros temporales y comprobo un cobro de 125,95 EUR en Banco, incluida la eliminacion del movimiento de un gasto eliminado. Login y lectura autenticada por ID se repitieron correctamente en la version 6.
6. La reconciliacion actual de Atlas `mis_finanzas_db` confirma 15/15 documentos importados, IDs iguales, `updatedAt` igual en users/companies/homes/incomes/expenses, totales de ingresos y gastos coincidentes y cero referencias huerfanas. La base auxiliar `test` aporta el lote separado de 215 jornadas recuperadas; no se mezclaran a ciegas otros datos de prueba asociados a cuentas reales.
7. El frontend pasa `npm run lint` y `npm run build`. La auditoria completa de npm confirmada el 2 de diciembre de 2026 no encuentra vulnerabilidades altas ni criticas; quedan 4 moderadas en dependencias de desarrollo de `vite-plugin-pwa`/Workbox (`glob` y `minimatch`). La auditoria de dependencias de produccion dio cero. No se aplico el arreglo `--force` porque npm propone bajar `vite-plugin-pwa` a 1.1.0, fuera del rango declarado. `VITE_API_BASE` en Vercel apunta a Supabase. El preview actualizado de `codex/supabase-migration` esta READY en [esta URL](https://mis-finanzas-app-git-codex-supabase-migration-hgfon.vercel.app); el bundle servido contiene la URL Supabase y el cliente OAuth corregido, sin URL Render ni ID OAuth anterior. Al 2 de diciembre de 2026, `www.misfinanzas.es` sigue en el ultimo deployment READY de `main` (commit `9415587`), cuyo bundle verificado aun apunta a Render.
8. Las cuentas sinteticas y sus datos de prueba se eliminaron; la consulta de verificacion confirmo cero cuentas y empresas temporales. Google OAuth real y un inicio de sesion con una cuenta real aun no se han probado.
9. Render y Mongo siguen activos como origen operativo y rollback; no se han apagado ni cambiado.

La Edge Function `api` esta activa en version 8. El endpoint de Stripe de pruebas `we_1UiINnCXTqNncVa8JpO4Yqjw` apunta a `/billing/webhook`; tras desplegar la validacion separada para test/live se disparo `customer.subscription.updated` y Stripe confirmo entregas `customer.subscription.created` y `customer.subscription.updated` con HTTP 200 y cero fallos. La ruta live `/billing/webhook/live` ya esta implementada, pero todavia no tiene secreto ni destino live. El preview apunta a Supabase; produccion sigue en el deployment anterior. No se ha cortado produccion ni se han apagado Render o MongoDB.

## Pendiente antes del corte de produccion

- Resolver los dos documentos archivados pendientes (stock negativo y solicitud con usuario no relacionado) solo con una correccion/confirmacion fiable del origen.
- Confirmar que el origen del preview esta autorizado en el cliente OAuth de Google y completar un inicio de sesion real interactivo; las pruebas sinteticas de API no sustituyen ese inicio de sesion.
- Reconciliar el delta final de Atlas `mis_finanzas_db` con Supabase justo antes del corte, y comprobar en particular los datos escritos desde la ultima lectura/importacion.
- Revisar las 4 vulnerabilidades moderadas de desarrollo sin forzar una bajada incompatible de `vite-plugin-pwa`.
- Configurar el webhook live de Stripe hacia `https://qrrbzckfrzghxaygwouo.supabase.co/functions/v1/api/billing/webhook/live` y guardar su firma como `STRIPE_WEBHOOK_SECRET_LIVE`; mantener intactos los endpoints actuales de Render durante la transicion.
- Antes de promover: detener temporalmente escrituras, comparar el delta final de Atlas con Supabase y confirmar el plan de rollback. Mantener Render y Atlas disponibles durante la verificacion.

## Aviso de secretos

`backend/.env.save` contenia campos de URI MongoDB y JWT y estaba versionado. Se retiro del indice de Git sin borrar el archivo local y se anadio a `.gitignore`. Esto no limpia el historial remoto: la URI MongoDB y el secreto JWT deben rotarse; las claves de Stripe que se compartieron anteriormente tambien deben considerarse expuestas y rotarse. No publicar un commit con valores secretos.
