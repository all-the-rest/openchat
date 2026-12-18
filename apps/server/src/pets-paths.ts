/**
 * The one pet route that carries raw PNG bytes instead of JSON. The request
 * guard and the node adapter need this predicate to exempt it from the JSON
 * content-type check and raise its pre-auth body cap.
 */
export const PETS_UPLOAD_PATH = "/api/pets"

export function isPetsUploadPath(pathname: string): boolean {
  return pathname === PETS_UPLOAD_PATH
}

/**
 * Pet-creation sessions (#89, slice D) live beside the stored sheets under
 * the same `.pets` root: `<pets>/.pets/creation/<user-key>/...`. Keeping the
 * name here lets the store's delete-all and the creation module agree without
 * importing each other.
 */
export const PETS_CREATION_DIR_NAME = "creation"
