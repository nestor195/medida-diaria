/* Almacén de clientes, pedidos, códigos y tokens.

   En producción es DynamoDB: una tabla con clave primaria `pk`, TTL en `exp` y
   cifrado en reposo del servicio. Acá se usan dos operaciones y nada más:
   traer por clave y guardar/borrar. En las pruebas se cambia por la versión en
   memoria, que tiene la misma forma.

   Por qué DynamoDB y no la base del backend: la base guarda las mediciones de
   los usuarios y sus reglas por fila dependen de una sesión. Los clientes y
   tokens OAuth son infraestructura de autenticación del servidor MCP: no son
   datos del usuario, no los consulta la app, y no conviene mezclarlos con las
   políticas de las mediciones. Además el TTL borra solo lo vencido. */

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';

export function crearAlmacenDynamo({ tabla, cliente, documento } = {}) {
  const ddb = documento || DynamoDBDocumentClient.from(cliente || new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });

  return {
    async traer(pk) {
      const salida = await ddb.send(new GetCommand({ TableName: tabla, Key: { pk } }));
      return salida.Item || null;
    },
    async guardar(item) {
      await ddb.send(new PutCommand({ TableName: tabla, Item: item }));
      return item;
    },
    /* Borrado condicional: si el ítem ya no está, devuelve false. Es lo que
       hace que un código de autorización sirva una sola vez aunque lleguen dos
       canjes a la vez. */
    async borrar(pk, { soloSiExiste = false } = {}) {
      try {
        await ddb.send(
          new DeleteCommand({
            TableName: tabla,
            Key: { pk },
            ...(soloSiExiste ? { ConditionExpression: 'attribute_exists(pk)' } : {}),
          })
        );
        return true;
      } catch (error) {
        if (error?.name === 'ConditionalCheckFailedException') return false;
        throw error;
      }
    },
  };
}

/* Versión en memoria, para las pruebas. */
export function crearAlmacenEnMemoria(inicial = new Map()) {
  const datos = inicial;
  return {
    datos,
    async traer(pk) {
      return datos.has(pk) ? datos.get(pk) : null;
    },
    async guardar(item) {
      datos.set(item.pk, item);
      return item;
    },
    async borrar(pk, { soloSiExiste = false } = {}) {
      if (soloSiExiste && !datos.has(pk)) return false;
      datos.delete(pk);
      return true;
    },
  };
}
