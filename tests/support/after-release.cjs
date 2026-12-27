// Перехватываем запись RELEASE внутри текущей транзакции до резервирования новой ставки.
exports.afterRelease = (bind, fail) =>
  function (manager) {
    const operations = bind.call(this, manager);
    const append = operations.journal.append.bind(operations.journal);

    operations.journal.append = async (posting) => {
      const recorded = await append(posting);
      if (posting.kind === "RELEASE") await fail(manager);

      return recorded;
    };

    return operations;
  };
