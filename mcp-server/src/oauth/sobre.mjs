/* Cifrado de la sesión del backend que se guarda junto a cada token.

   Cuando el usuario autoriza, el servidor entra a Medida Diaria con su email y
   contraseña y obtiene una sesión propia de ese cliente. Esa sesión es la que
   permite consultar el backend con las reglas por fila del usuario. No se le
   entrega al cliente: queda cifrada en la tabla y solo el servidor la abre.

   Se cifra con una clave simétrica de KMS del mismo stack. Así, una copia de la
   tabla no alcanza para usar las sesiones: hace falta también el permiso
   kms:Decrypt sobre esa clave. */

import { KMSClient, EncryptCommand, DecryptCommand } from '@aws-sdk/client-kms';

const CONTEXTO = { aplicacion: 'medida-diaria', uso: 'sesion-oauth' };

export function crearSobreKms({ claveId, cliente } = {}) {
  const kms = cliente || new KMSClient({});

  return {
    async cifrar(texto) {
      const salida = await kms.send(
        new EncryptCommand({
          KeyId: claveId,
          Plaintext: Buffer.from(texto, 'utf8'),
          EncryptionContext: CONTEXTO,
        })
      );
      return Buffer.from(salida.CiphertextBlob).toString('base64');
    },
    async descifrar(cifrado) {
      const salida = await kms.send(
        new DecryptCommand({
          CiphertextBlob: Buffer.from(cifrado, 'base64'),
          EncryptionContext: CONTEXTO,
        })
      );
      return Buffer.from(salida.Plaintext).toString('utf8');
    },
  };
}

/* Para las pruebas: guarda el texto tal cual, con el mismo contrato. */
export function crearSobreEnMemoria() {
  return {
    async cifrar(texto) {
      return Buffer.from(texto, 'utf8').toString('base64');
    },
    async descifrar(cifrado) {
      return Buffer.from(cifrado, 'base64').toString('utf8');
    },
  };
}
