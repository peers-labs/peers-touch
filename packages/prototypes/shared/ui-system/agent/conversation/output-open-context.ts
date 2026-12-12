import { createContext } from 'react';
import type { OutputView } from './types';

/**
 * Opens an artifact in the host's right Workbench board. Provided by
 * AgentFeature; surfaces rendered outside the workbench (gallery, tests,
 * other hosts) leave it null and OutputCollection keeps its Dialog preview.
 */
export const OutputOpenContext = createContext<((output: OutputView) => void) | null>(null);
