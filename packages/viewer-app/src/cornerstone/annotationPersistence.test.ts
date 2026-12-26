import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { DicomStudy } from '../types/dicom';

const getAllAnnotations = vi.fn();
const addAnnotation = vi.fn();

vi.mock('@cornerstonejs/tools', () => ({
  annotation: { state: { getAllAnnotations, addAnnotation } },
}));

const { serializeAnnotations, restoreAnnotations } = await import('./annotationPersistence');

function study(overrides: Partial<DicomStudy> = {}): DicomStudy {
  return {
    studyInstanceUID: 'study-1',
    studyDate: '',
    studyDescription: '',
    accessionNumber: '',
    patientName: '',
    patientId: '',
    patientBirthDate: '',
    patientSex: '',
    series: [],
    ...overrides,
  };
}

beforeEach(() => {
  getAllAnnotations.mockReset();
  addAnnotation.mockReset();
});

describe('serializeAnnotations', () => {
  it('keeps measurement-tool annotations with a series UID', () => {
    getAllAnnotations.mockReturnValue([
      {
        annotationUID: 'uid-1',
        metadata: { toolName: 'Length', seriesInstanceUID: 'series-1' },
        data: { cachedStats: { t: { length: 10, unit: 'mm' } } },
      },
    ]);
    const result = serializeAnnotations([]);
    expect(result).toEqual([
      {
        annotationUID: 'uid-1',
        toolName: 'Length',
        seriesInstanceUID: 'series-1',
        // Computed from the live annotation before cachedStats is stripped below -- see
        // SerializedAnnotationEntry.displaySummary's own comment for why.
        displaySummary: { label: 'Length', value: '10.00', unit: 'mm' },
        // cachedStats is stripped, not kept -- see the next test.
        data: { cachedStats: {} },
        metadata: { toolName: 'Length', seriesInstanceUID: 'series-1' },
      },
    ]);
  });

  it('strips data.cachedStats rather than saving it, since its keys are tied to this session’s imageId/volumeId and can never match a future one', () => {
    getAllAnnotations.mockReturnValue([
      {
        annotationUID: 'uid-1',
        metadata: { toolName: 'Length', seriesInstanceUID: 'series-1' },
        data: { handles: { points: [] }, cachedStats: { 'volumeId:abc': { length: 42, unit: 'mm' } } },
      },
    ]);
    const [entry] = serializeAnnotations([]);
    expect(entry.data).toEqual({ handles: { points: [] }, cachedStats: {} });
  });

  it('omits displaySummary when the annotation has no computed value yet, rather than carry over a placeholder dash', () => {
    getAllAnnotations.mockReturnValue([
      { annotationUID: 'uid-1', metadata: { toolName: 'Angle', seriesInstanceUID: 'series-1' }, data: {} },
    ]);
    const [entry] = serializeAnnotations([]);
    expect(entry).not.toHaveProperty('displaySummary');
  });

  it('drops navigation annotations (e.g. Crosshairs) that are not real measurements', () => {
    getAllAnnotations.mockReturnValue([
      { annotationUID: 'uid-1', metadata: { toolName: 'Crosshairs', seriesInstanceUID: 'series-1' }, data: {} },
    ]);
    expect(serializeAnnotations([])).toEqual([]);
  });

  it('drops annotations with no annotationUID or no series UID', () => {
    getAllAnnotations.mockReturnValue([
      { metadata: { toolName: 'Length', seriesInstanceUID: 'series-1' }, data: {} },
      { annotationUID: 'uid-2', metadata: { toolName: 'Length' }, data: {} },
    ]);
    expect(serializeAnnotations([])).toEqual([]);
  });

  it('replaces a stack annotation’s referencedImageId with the stable SOPInstanceUID it points at', () => {
    const studies = [
      study({
        series: [
          {
            seriesInstanceUID: 'series-1',
            seriesNumber: '1',
            seriesDescription: '',
            modality: 'CT',
            isVolumeCandidate: false,
            isMultiframeCine: false,
            instances: [{ imageId: 'dicomfile:3', sopInstanceUID: 'sop-42', instanceNumber: 1, numberOfFrames: 1 }],
          },
        ],
      }),
    ];
    getAllAnnotations.mockReturnValue([
      {
        annotationUID: 'uid-1',
        metadata: { toolName: 'ArrowAnnotate', seriesInstanceUID: 'series-1', referencedImageId: 'dicomfile:3' },
        data: { label: 'nodule' },
      },
    ]);
    const [entry] = serializeAnnotations(studies);
    expect(entry.referencedSopInstanceUID).toBe('sop-42');
    expect(entry.metadata).not.toHaveProperty('referencedImageId');
  });
});

describe('restoreAnnotations', () => {
  it('re-adds an annotation whose series is present in the reopened studies', () => {
    const studies = [study({ series: [{ seriesInstanceUID: 'series-1' } as DicomStudy['series'][number]] })];
    const restored = restoreAnnotations(
      [
        {
          annotationUID: 'uid-1',
          toolName: 'Length',
          seriesInstanceUID: 'series-1',
          data: { cachedStats: {} },
          metadata: { FrameOfReferenceUID: 'for-1' },
        },
      ],
      studies,
    );
    expect(restored).toBe(1);
    expect(addAnnotation).toHaveBeenCalledWith(
      expect.objectContaining({ annotationUID: 'uid-1', metadata: expect.objectContaining({ toolName: 'Length', seriesInstanceUID: 'series-1' }) }),
      'for-1',
    );
  });

  it('stashes a carried-over displaySummary onto data.syncedDisplay, never merging it into cachedStats itself', () => {
    const studies = [study({ series: [{ seriesInstanceUID: 'series-1' } as DicomStudy['series'][number]] })];
    restoreAnnotations(
      [
        {
          annotationUID: 'uid-1',
          toolName: 'Length',
          seriesInstanceUID: 'series-1',
          displaySummary: { label: 'Length', value: '12.35', unit: 'mm' },
          data: { handles: {}, cachedStats: {} },
          metadata: { FrameOfReferenceUID: 'for-1' },
        },
      ],
      studies,
    );
    expect(addAnnotation).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { handles: {}, cachedStats: {}, syncedDisplay: { label: 'Length', value: '12.35', unit: 'mm' } },
      }),
      'for-1',
    );
  });

  it('skips an annotation with no FrameOfReferenceUID in its saved metadata', () => {
    const studies = [study({ series: [{ seriesInstanceUID: 'series-1' } as DicomStudy['series'][number]] })];
    const restored = restoreAnnotations(
      [{ annotationUID: 'uid-1', toolName: 'Length', seriesInstanceUID: 'series-1', data: {}, metadata: {} }],
      studies,
    );
    expect(restored).toBe(0);
    expect(addAnnotation).not.toHaveBeenCalled();
  });

  it('skips an annotation whose series is no longer in the reopened studies', () => {
    const restored = restoreAnnotations(
      [{ annotationUID: 'uid-1', toolName: 'Length', seriesInstanceUID: 'series-missing', data: {}, metadata: {} }],
      [study({ series: [{ seriesInstanceUID: 'series-1' } as DicomStudy['series'][number]] })],
    );
    expect(restored).toBe(0);
    expect(addAnnotation).not.toHaveBeenCalled();
  });

  it('remaps referencedSopInstanceUID to the freshly loaded imageId for the same image', () => {
    const studies = [
      study({
        series: [
          {
            seriesInstanceUID: 'series-1',
            seriesNumber: '1',
            seriesDescription: '',
            modality: 'CT',
            isVolumeCandidate: false,
            isMultiframeCine: false,
            instances: [{ imageId: 'dicomfile:0', sopInstanceUID: 'sop-42', instanceNumber: 1, numberOfFrames: 1 }],
          },
        ],
      }),
    ];
    restoreAnnotations(
      [
        {
          annotationUID: 'uid-1',
          toolName: 'ArrowAnnotate',
          seriesInstanceUID: 'series-1',
          referencedSopInstanceUID: 'sop-42',
          data: { label: 'nodule' },
          metadata: { FrameOfReferenceUID: 'for-1' },
        },
      ],
      studies,
    );
    expect(addAnnotation).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ referencedImageId: 'dicomfile:0' }) }),
      'for-1',
    );
  });

  it('skips a stack-anchored annotation whose image is no longer found by SOPInstanceUID', () => {
    const studies = [
      study({
        series: [
          {
            seriesInstanceUID: 'series-1',
            seriesNumber: '1',
            seriesDescription: '',
            modality: 'CT',
            isVolumeCandidate: false,
            isMultiframeCine: false,
            instances: [{ imageId: 'dicomfile:0', sopInstanceUID: 'sop-different', instanceNumber: 1, numberOfFrames: 1 }],
          },
        ],
      }),
    ];
    const restored = restoreAnnotations(
      [
        {
          annotationUID: 'uid-1',
          toolName: 'ArrowAnnotate',
          seriesInstanceUID: 'series-1',
          referencedSopInstanceUID: 'sop-42',
          data: {},
          metadata: {},
        },
      ],
      studies,
    );
    expect(restored).toBe(0);
    expect(addAnnotation).not.toHaveBeenCalled();
  });

  it('keeps going and reports a lower restored count if one annotation throws while being added', () => {
    addAnnotation.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const studies = [study({ series: [{ seriesInstanceUID: 'series-1' } as DicomStudy['series'][number]] })];
    const restored = restoreAnnotations(
      [
        { annotationUID: 'uid-1', toolName: 'Length', seriesInstanceUID: 'series-1', data: {}, metadata: { FrameOfReferenceUID: 'for-1' } },
        { annotationUID: 'uid-2', toolName: 'Length', seriesInstanceUID: 'series-1', data: {}, metadata: { FrameOfReferenceUID: 'for-1' } },
      ],
      studies,
    );
    expect(restored).toBe(1);
    expect(addAnnotation).toHaveBeenCalledTimes(2);
  });
});
