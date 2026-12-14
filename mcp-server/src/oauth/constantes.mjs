/* Piezas fijas del servidor de autorización OAuth 2.1 del servidor MCP.

   El objetivo: que un cliente como Claude Desktop tenga su propio token,
   emitido acá, revocable y con alcance limitado, en vez de la sesión de la
   cuenta (que da lectura y escritura completas hasta que vence).

   Lo que se guarda en la tabla:
     client#<id>   clientes registrados (nombre y redirect_uris)
     req#<id>      pedidos de consentimiento en curso (10 minutos)
     code#<hash>   códigos de autorización, de un solo uso (5 minutos)
     at#<hash>     access tokens (1 hora)
     rt#<hash>     refresh tokens (30 días)

   Los tokens son opacos: en la tabla queda el SHA-256, nunca el valor. La
   sesión del backend que se crea para cada cliente va cifrada con KMS. */

export const ACCESO_PREFIJO = 'mdat_';
export const REFRESCO_PREFIJO = 'mdrt_';

export const ALCANCE_LECTURA = 'mediciones:read';
export const ALCANCE_ESCRITURA = 'mediciones:write';
export const ALCANCES = [ALCANCE_LECTURA, ALCANCE_ESCRITURA];

/* Duraciones, en segundos. */
export const VIDA_PEDIDO = 10 * 60;
export const VIDA_CODIGO = 5 * 60;
export const VIDA_ACCESO = 60 * 60;
export const VIDA_REFRESCO = 30 * 24 * 60 * 60;

export const TIPO_ACCESO = 'acceso';
export const TIPO_REFRESCO = 'refresco';

export const NOMBRE_SERVICIO = 'Medida Diaria';
