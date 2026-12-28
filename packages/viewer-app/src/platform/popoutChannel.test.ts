import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useViewerStore } from '../state/store';
import type { DicomStudy } from '../types/dicom';

vi.mock('@cornerstonejs/dicom-image-loader', () => ({
  default: {
    wadouri: {
      fileManager: {
        get: vi.fn(() => new Blob(['x'])),
        add: vi.fn(() => 'wadouri:fake'),
      },
    },
  },
}));

import { listenForPopoutRequests, requestSlotData } from './popoutChannel';

function makeStudy(seriesInstanceUID: string): DicomStudy {
  return {
    studyInstanceUID: 'study-1',
    studyDate: '',
    studyDescription: '',
    accessionNumber: '',
    patientName: 'Test Patient',
    patientId: '',
    patientBirthDate: '',
    patientSex: '',
    series: [
      {
        seriesInstanceUID,
        seriesNumber: '1',
        seriesDescription: '',
        modality: 'CT',
        isVolumeCandidate: true,
        isMultiframeCine: false,
        instances: [{ imageId: 'wadouri:0', sopInstanceUID: 'sop-1', instanceNumber: 1, numberOfFrames: 1 }],
      },
    ],
  };
}

// Pop-out windows ask for a slot's data over a BroadcastChannel; real browsers and this test's
// Node/jsdom environment both implement it the same way, so no mock is needed here.

describe('requestSlotData / listenForPopoutRequests', () => {
  // listenForPopoutRequests is meant to be called once, for the lifetime of the main window --
  // it opens a channel with no way to close it. Calling it once here (rather than per test)
  // avoids leaking one open BroadcastChannel per test, each of which would otherwise answer
  // every later test's request too.
  beforeAll(() => {
    listenForPopoutRequests();
  });

  afterEach(() => {
    useViewerStore.setState({ studies: [], slots: useViewerStore.getState().slots, seriesViewMemory: {} });
  });

  it('carries the main window\'s remembered window/level and slice position to the pop-out', async () => {
    const seriesInstanceUID = 'series-view-memory';
    const study = makeStudy(seriesInstanceUID);
    useViewerStore.setState({
      studies: [study],
      slots: [{ id: 'slot-0', kind: 'mpr-axial', seriesInstanceUID }],
      seriesViewMemory: {
        [seriesInstanceUID]: {
          voiRange: { lower: -200, upper: 400 },
          sliceIndexByPlane: { 'mpr-axial': 42 },
        },
      },
    });

    const result = await requestSlotData('slot-0');

    expect(result.viewMemory).toEqual({
      voiRange: { lower: -200, upper: 400 },
      sliceIndexByPlane: { 'mpr-axial': 42 },
    });
  });

  it('omits viewMemory when the main window never remembered a view for that series', async () => {
    const seriesInstanceUID = 'series-untouched';
    const study = makeStudy(seriesInstanceUID);
    useViewerStore.setState({
      studies: [study],
      slots: [{ id: 'slot-0', kind: 'mpr-axial', seriesInstanceUID }],
      seriesViewMemory: {},
    });

    const result = await requestSlotData('slot-0');

    expect(result.viewMemory).toBeUndefined();
  });
});
