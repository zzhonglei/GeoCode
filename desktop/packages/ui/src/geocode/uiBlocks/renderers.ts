import { Bars } from './Bars';
import { Files } from './Files';
import { Pipeline } from './Pipeline';
import { Plot } from './Plot';
import { Table } from './Table';

/** How GeoCode's components draw, by name; upstream's `UiBlock.tsx` takes them in place of its own of those names. */
export const renderers = { Table, Bars, Plot, Pipeline, Files };
