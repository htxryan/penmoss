import {
  createElement,
  lazy,
  Suspense,
  useState,
  type ComponentType,
  type LazyExoticComponent,
  type ReactNode,
} from 'react';
import { partLoader } from '../load-part';
import { PartBoundary } from './PartBoundary';

/**
 * A part whose code loads the first time it shows. When it can't, it says so in the part's place,
 * and Try Again asks for it again (`React.lazy` alone keeps a failure for the page's life).
 */
export function lazyPart<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  { what, loading }: { readonly what: string; readonly loading: ReactNode },
): ComponentType<Props> {
  const loader = partLoader(load);
  const ask = (): LazyExoticComponent<ComponentType<Props>> =>
    lazy(async () => ({ default: await loader() }));
  let latest = ask();
  return function LazyPart(props: Props) {
    const [part, setPart] = useState(() => latest);
    return (
      <PartBoundary
        what={what}
        onRetry={() => {
          latest = ask();
          setPart(() => latest);
        }}
      >
        <Suspense fallback={loading}>{createElement(part as ComponentType<Props>, props)}</Suspense>
      </PartBoundary>
    );
  };
}
