/**
 * Where a notebook is on GitHub, and its key (PEN-201): the relay names each notebook it serves
 * by it, and the app in a browser reaches that notebook's git by it (`/app/git/<key>`).
 */
export interface Place {
  /** `<owner>/<repo>`. */
  readonly repository: string;
  readonly branch: string;
  /** The notebook's folder as `dir/`, or '' at the repository's root. */
  readonly root: string;
}

/** A place's key: the same repository, branch and directory are the same notebook. */
export const placeKey = (place: Place) => `${place.repository}#${place.branch}:${place.root}`;
