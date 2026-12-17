/**
 * The one pet route that carries raw PNG bytes instead of JSON. The request
 * guard and the node adapter need this predicate to exempt it from the JSON
 * content-type check and raise its pre-auth body cap.
 */
export const PETS_UPLOAD_PATH = "/api/pets"

export function isPetsUploadPath(pathname: string): boolean {
  return pathname === PETS_UPLOAD_PATH
}
