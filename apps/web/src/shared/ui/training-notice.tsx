export function TrainingNotice({ inline = false }: { inline?: boolean }) {
  return (
    <p className="training-notice" data-training={inline ? 'dialog' : 'page'}>
      Учебные средства
    </p>
  );
}
