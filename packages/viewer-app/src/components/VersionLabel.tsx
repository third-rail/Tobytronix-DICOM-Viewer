interface Props {
  /** The empty-state screen has no toolbar to sit in, so it floats in a fixed corner instead. */
  floating?: boolean;
}

export default function VersionLabel({ floating }: Props) {
  return (
    <div className={`version-label ${floating ? 'version-label-floating' : ''}`} title="Build version">
      {__APP_VERSION_LABEL__}
    </div>
  );
}
