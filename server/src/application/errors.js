// Fallo de autenticación. Es el mismo error tanto si el email no existe como si
// la contraseña no coincide, para no revelar cuál de los dos falla.
export class InvalidCredentialsError extends Error {
  constructor() {
    super('Credenciales inválidas');
    this.name = 'InvalidCredentialsError';
  }
}

// Token de sesión ausente de forma, manipulado, firmado con otra clave, con un
// algoritmo no admitido o caducado. No se distingue la causa.
export class InvalidTokenError extends Error {
  constructor(message = 'Token inválido') {
    super(message);
    this.name = 'InvalidTokenError';
  }
}

// El usuario indicado no existe (o su identificador no tiene un formato válido).
export class UserNotFoundError extends Error {
  constructor() {
    super('Usuario no encontrado');
    this.name = 'UserNotFoundError';
  }
}

// Ya hay otro usuario con el mismo email.
export class DuplicateEmailError extends Error {
  constructor() {
    super('Ya existe un usuario con ese email');
    this.name = 'DuplicateEmailError';
  }
}

// Un administrador intenta eliminar su propia cuenta.
export class SelfDeletionError extends Error {
  constructor() {
    super('No puedes eliminar tu propia cuenta');
    this.name = 'SelfDeletionError';
  }
}

// La tarjeta no existe, su identificador no tiene formato válido o no está
// relacionada con el usuario: no se distingue entre los tres casos.
export class CardNotFoundError extends Error {
  constructor() {
    super('Tarjeta no encontrada');
    this.name = 'CardNotFoundError';
  }
}

// Ya existe una tarjeta con el identificador que envía el cliente (paso 10).
export class CardConflictError extends Error {
  constructor() {
    super('La tarjeta ya existe');
    this.name = 'CardConflictError';
  }
}

// El usuario ve la tarjeta pero no es su propietario (tarjeta compartida, fase 2).
export class CardForbiddenError extends Error {
  constructor() {
    super('Acceso denegado');
    this.name = 'CardForbiddenError';
  }
}

// El grupo no existe, su id no es válido o lo creó otro administrador (paso
// 12): no se distingue, para no revelar qué grupos existen.
export class GroupNotFoundError extends Error {
  constructor() {
    super('Grupo no encontrado');
    this.name = 'GroupNotFoundError';
  }
}

// Alta de grupo sin ningún miembro aparte del creador (paso 12).
export class InvalidGroupError extends Error {
  constructor() {
    super('Datos de grupo no válidos');
    this.name = 'InvalidGroupError';
  }
}

// Algún miembro no existe o no tiene clave pública certificada (paso 12).
export class InvalidGroupMembersError extends Error {
  constructor() {
    super('Algún miembro no existe o no tiene clave certificada');
    this.name = 'InvalidGroupMembersError';
  }
}

// Alguna envoltura de K_G no mide lo que el módulo RSA de la clave pública
// de su miembro (paso 13).
export class InvalidGroupKeysError extends Error {
  constructor() {
    super('Alguna clave de grupo envuelta no es válida');
    this.name = 'InvalidGroupKeysError';
  }
}

// Se intenta borrar un usuario que pertenece a algún grupo (paso 12).
export class UserInGroupError extends Error {
  constructor() {
    super('El usuario pertenece a algún grupo');
    this.name = 'UserInGroupError';
  }
}

// Alta de una tarjeta de grupo envuelta con una versión de K_G que ya no es
// la del grupo (paso 14; la versión cambia al rotar, paso 16).
export class GroupKeyVersionError extends Error {
  constructor() {
    super('La clave del grupo ha cambiado');
    this.name = 'GroupKeyVersionError';
  }
}

/** El grupo ya tiene contrato (paso 15): no se sustituye. */
export class GroupContractExistsError extends Error {
  constructor() {
    super('El grupo ya tiene contrato');
    this.name = 'GroupContractExistsError';
  }
}

/**
 * El contrato no existe o quien pregunta no es miembro del grupo (paso 15):
 * los dos casos responden igual.
 */
export class GroupContractNotFoundError extends Error {
  constructor() {
    super('Contrato no encontrado');
    this.name = 'GroupContractNotFoundError';
  }
}
