// ============================================================================
//  Ventas: sustituto de las librerías de cifrado de `mdb-reader` en el navegador
// ----------------------------------------------------------------------------
//  `mdb-reader` trae `browserify-aes` y `create-hash` para abrir bases de datos
//  de Access CIFRADAS. Esas dos librerías dan por hecho que existe el `process`
//  de Node y rompen al cargarse en el navegador («process is not defined»), y
//  los .MDB de Factusol no van cifrados ni llevan contraseña. `vite.config.ts`
//  las cambia por este fichero: leer un .MDB normal funciona igual, y uno
//  cifrado da este error en vez de un fallo raro.
// ============================================================================
const sinCifrado = (): never => {
  throw new Error("Este fichero .MDB está cifrado o protegido con contraseña y no se puede leer desde el panel.");
};
/** `browserify-aes` se usa como `aes.createDecipheriv(…)`; `create-hash`, como función. Este valor sirve para los dos. */
sinCifrado.createDecipheriv = sinCifrado;

export default sinCifrado;
