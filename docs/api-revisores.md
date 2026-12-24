# Revisión de precios desde un sistema externo

ComparaTech muestra cada precio con la fecha de su última revisión. Desde el
23-11-2026 Mercado Libre no entrega precios a la aplicación, así que los
precios se revisan a mano: una persona abre la ficha de Mercado Libre, mira el
precio y lo anota. Hay dos formas de hacerlo:

1. **En el admin del sitio**: la página Precios (`/admin/precios`), con un
   usuario de rol revisor (ver `ADMIN_REVISORES` en el README). No necesita nada
   más.
2. **Desde un sistema propio o un Excel**, con las dos direcciones de abajo.

Las dos formas conviven: un precio guardado por cualquiera de ellas queda igual
(24 horas como precio de hoy, con el nombre de quien lo revisó).

## Clave

Las cinco direcciones piden la cabecera `Authorization: Bearer <clave>`. La clave
la entrega el dueño del sitio por un canal privado. Sin la cabecera, o con otra
clave, responden `401`.

## Pedir la lista de productos a revisar

```
GET https://www.comparatech.cl/api/revisores/productos
```

Parámetros opcionales en la dirección:

| Parámetro | Qué hace |
|---|---|
| `formato=csv` | Entrega un archivo CSV (se abre en Excel) en vez de JSON. |
| `cuantos=100` | Cuántos productos, de 1 a 500. Sin él, 50. |
| `revisor=ana` | Solo la parte que le toca hoy a esa persona. El reparto cambia cada día. |
| `pendientes=1` | Deja fuera los productos que ya se revisaron hoy (en este día de Chile, por quien sea), y también los que hoy quedaron retenidos (vuelven mañana). Cada mañana vuelve completa, sin importar a qué hora se revisó ayer. Con esto la lista siempre es lo que falta, aunque otra persona u otro computador haya revisado una parte. |
| `en_pausa=1` | Agrega al final los productos en pausa (su ficha puede no mostrar precio). Sin él, los productos dados de baja no van. |
| `candidatos=0` | Deja fuera los productos nuevos del final (ver más abajo). Sin él, van siempre. |

La lista es todo el sitio, en orden de prioridad: primero lo que más conviene
revisar (lo que más se abre hacia Mercado Libre) y después el resto, de lo que
lleva más tiempo sin revisarse a lo más reciente. Se arma al momento. Cada producto trae:

| Campo | Significado |
|---|---|
| `prioridad` | 1 es el que más conviene revisar. |
| `id` | Id del producto en el sitio. Es el que se manda de vuelta. |
| `ml_id` | Id de la ficha en Mercado Libre (`MLC…`). También sirve para mandar de vuelta. |
| `nombre`, `marca` | Para reconocerlo. |
| `link` | La ficha de Mercado Libre, limpia (sin link de afiliado): abrirla no cuenta como clic. |
| `precio`, `tachado` | Lo que el sitio tiene guardado hoy, en pesos. |
| `revisado_el` | Cuándo se revisó por última vez. |
| `estado` | `hoy` (revisado en las últimas 24 horas), `referencia` o `sin_precio`. |
| `a_la_venta` | `false` si está en pausa. |
| `clics_30d` | Clics hacia Mercado Libre en los últimos 30 días. |
| `revisor` | A quién le toca hoy, si hay revisores configurados. |
| `nuevo` | `true` en los productos nuevos del final; `false` en los del sitio. |

### Productos nuevos al final de la lista (desde el 16-12-2026)

Después de los productos del sitio vienen productos que **todavía no están
publicados**: cada mañana el sitio toma hasta 20 de lo más buscado en Mercado
Libre. Van con `"nuevo": true`, `"precio": 0`, `"estado": "sin_precio"` y
`"a_la_venta": false`, y no cuentan en `cuantos` (vienen además). La
respuesta JSON dice cuántos son en `nuevos`.

Se revisan igual que los demás: abrir la ficha y mandar de vuelta el precio
que muestra (con su `id` o su `ml_id`), o `ya_no_se_vende` si no muestra
precio. Con el precio **se publican solos** en el sitio (`"estado":
"publicado"`), salvo que dejen muy poca comisión (`"descartado"`). Con
`ya_no_se_vende` no entran (`"descartado"`). Los que nadie revisa en 7 días
salen de la lista.

Ejemplo de respuesta JSON (recortado):

```json
{
  "generado_el": "2026-12-02T13:00:00.000Z",
  "total": 50,
  "revisores": ["ana", "juan", "pedro"],
  "productos": [
    {
      "prioridad": 1,
      "id": "0e69da95-b999-48cb-a65c-6945bf8eb4d4",
      "ml_id": "MLC41251575",
      "nombre": "Pack Viral Look Lifter Gloss + Sky High",
      "marca": "Maybelline",
      "link": "https://www.mercadolibre.cl/p/MLC41251575",
      "precio": 16990,
      "tachado": 19990,
      "revisado_el": "2026-12-01T17:25:00.000Z",
      "estado": "hoy",
      "a_la_venta": true,
      "clics_30d": 12,
      "revisor": "ana"
    }
  ]
}
```

## Pedir solo el avance (cuántos faltan)

```
GET https://www.comparatech.cl/api/revisores/productos/count
```

Los mismos productos de la lista anterior, pero solo contados: sirve para
mostrar el avance del día sin bajar la lista. Acepta `revisor=nombre` para
contar solo la parte que le toca hoy a esa persona.

```json
{
  "generado_el": "2026-12-02T19:30:00.000Z",
  "revisor": null,
  "total": 181,
  "revisados_hoy": 58,
  "pendientes": 123,
  "en_pausa": 19,
  "revisores": ["ana", "juan"]
}
```

`total` son los productos a la venta; `revisados_hoy` los que ya se
revisaron en este día de Chile (o quedaron retenidos hoy, desde el 24-12-2026) (desde el 20-12-2026; antes, en las últimas 24
horas); `pendientes` la resta.
`en_pausa` no entra en `total`.

## Pedir el catálogo completo

```
GET https://www.comparatech.cl/api/revisores/catalogo?pagina=1
```

La base de productos del sitio tal como está en este momento (solo lectura),
sin orden de prioridad: todo lo visible en el sitio, a la venta o en pausa.
Va de a 500 por página; `siguiente` trae el número de la página que sigue, o
`null` en la última. Con `formato=csv` entrega cada página como archivo.

Cada producto trae `id`, `ml_id`, `nombre`, `marca`, `categoria`, `link` (la
ficha limpia de Mercado Libre, sin afiliado), `ficha` (la página en
comparatech.cl), `precio`, `tachado`, `revisado_el`, `estado`, `a_la_venta` y
`agregado_el`. Los precios que se devuelven se mandan igual que los de la
lista diaria, con el mismo `id` o `ml_id`.

```json
{
  "generado_el": "2026-12-02T15:30:00.000Z",
  "pagina": 1,
  "por_pagina": 500,
  "total_pagina": 500,
  "siguiente": 2,
  "productos": [ { "id": "…", "ml_id": "MLC41251575", "nombre": "…", "precio": 16990, "a_la_venta": true } ]
}
```

## Devolver los precios vistos

```
POST https://www.comparatech.cl/api/revisores/precios
Content-Type: application/json
```

```json
{
  "revisor": "ana",
  "precios": [
    { "id": "0e69da95-b999-48cb-a65c-6945bf8eb4d4", "precio": 16990, "tachado": 19990 },
    { "ml_id": "MLC41251575", "precio": 17990, "confirmar": true },
    { "ml_id": "MLC63063977", "ya_no_se_vende": true }
  ]
}
```

- `revisor`: el nombre de la persona, tal como está en la lista de revisores
  del sitio. Queda en el registro de actividad y en el conteo del día.
- Cada elemento lleva `id` (del sitio) o `ml_id` (`MLC…`), y:
  - `precio`: el precio que muestra la ficha, en pesos (número, o texto como
    `"17.990"`). Obligatorio salvo con `ya_no_se_vende`.
  - `tachado`: el precio tachado que muestra la ficha, si muestra uno. Si no es
    mayor que `precio`, si es más de 3 veces `precio`, o si es más de 2,5 veces
    y distinto del tachado ya guardado, no se guarda: el precio sí, sin tachado
    (la respuesta trae `"tachado_descartado": true`).
  - `ya_no_se_vende: true`: la ficha no muestra ningún precio (solo "Productos
    relacionados"). Si el producto está a la venta, **no se pausa**: queda
    `retenido` hasta que el dueño lo confirme. Si ya estaba en pausa, **sale del
    sitio** (la respuesta trae `"retirado": true`; el dueño lo puede recuperar).
    Desde el 15-12-2026, además, un producto que lleva 7 días en pausa sin que
    nadie le guarde un precio sale solo.
  - `confirmar: true`: ya no hace falta. Un precio que cambió 40% o más respecto
    del guardado queda `retenido` para el dueño, venga o no con `confirmar`.
- Hasta 200 precios por llamada.

La respuesta dice qué pasó con cada uno:

```json
{
  "revisor": "ana",
  "guardados": 1, "en_pausa": 0, "retenidos": 2, "confirmar": 0, "publicados": 0, "descartados": 0, "errores": 0,
  "resultados": [
    { "estado": "guardado", "id": "0e69…", "precio": 16990, "tachado": 19990, "cambio": false, "volvio_al_sitio": false, "tachado_descartado": false },
    { "estado": "retenido", "id": "…", "mensaje": "El precio guardado era $29.999 y llegó $69.990 (+133%): queda para que lo confirme el dueño." },
    { "estado": "retenido", "id": "…", "mensaje": "Sigue a la venta hasta que el dueño confirme que ya no se vende." }
  ]
}
```

`estado` puede ser `guardado`, `retenido`, `en_pausa` (solo si ya estaba en
pausa), `confirmar` o `error` (con `mensaje`). Para los productos nuevos del
final de la lista: `publicado` (con `slug`, `precio`, `tachado`) o
`descartado` (con `mensaje`). Un `retenido` no es un error: no
hay que reenviarlo; el dueño lo resuelve en el admin.

## Proponer productos nuevos

```
POST https://www.comparatech.cl/api/revisores/propuestas
Content-Type: application/json
```

```json
{
  "revisor": "ana",
  "productos": [
    { "ml_id": "MLC41251575", "precio": 129990, "tachado": 149990 },
    { "link": "https://www.mercadolibre.cl/p/MLC12345678", "precio": 59990 }
  ]
}
```

Cada producto va con el código de su ficha (`ml_id`, el `MLC…` de la
dirección `mercadolibre.cl/p/MLC…`) o con ese `link`, más el `precio` que la
persona vio en la ficha y, si muestra uno más alto tachado, el `tachado`.
Hasta 20 por llamada. Los links cortos (`meli.la`) y las publicaciones de un
vendedor (`articulo.mercadolibre.cl/MLC-…`) no sirven: hay que mandar la ficha.

El sitio revisa cada ficha en Mercado Libre (que exista, tenga foto y caiga
en una categoría del sitio) y la deja en la cola de **Candidatos**, con ese
precio, para que el dueño la apruebe o la rechace. **Nada se publica solo.**

Con `"solo_revisar": true` contesta lo mismo sin guardar nada: sirve para
probar.

La respuesta trae un resultado por producto, con `estado`:

| Estado | Significado |
|---|---|
| `en_cola` | Quedó en Candidatos, a la espera del dueño. |
| `ya_en_cola` | Ya estaba propuesto; se puso al día con este precio. |
| `ya_en_sitio` | El producto ya está publicado en el sitio. |
| `no_existe` | Mercado Libre no tiene una ficha con ese código. |
| `no_se_puede` | No pasa los filtros del sitio (`mensaje` dice por qué). |
| `error` | Falló al guardar (`mensaje`). |

## Reglas

- El precio que se anota es el que paga cualquier persona en la ficha de
  Mercado Libre, sin cuotas ni tarjetas específicas.
- La lista y las fichas se revisan a mano, por personas. Mercado Libre prohíbe
  leer su sitio con programas: esta puerta no sirve para eso y no se debe usar
  con lecturas automáticas de mercadolibre.cl.
