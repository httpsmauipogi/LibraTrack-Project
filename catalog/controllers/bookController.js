import { Op } from "sequelize";
import { Book, Borrowing, User, sequelize } from "../models/index.js";
import { uploadedCoverPath } from "../middleware/upload.js";
import {
  ACTIVE_STATUSES,
  REVIEW_STATUSES,
  isActiveStatus,
  normalizeBorrowingStatus,
  statusLabel,
  statusQueryVariants
} from "../../shared/borrowing-status.js";

// Public catalog site: read-only view of the same books Catalog Admin manages.
export const catalogPage = async (req, res) => {
  const q = String(req.query.q || "").trim();
  const category = String(req.query.category || "").trim();
  const where = {};
  if (category) where.category = category;
  if (q) {
    where[Op.or] = [
      { title: { [Op.like]: `%${q}%` } },
      { author: { [Op.like]: `%${q}%` } }
    ];
  }

  try {
    const books = await Book.findAll({ where, order: [["title", "ASC"]] });
    const categories = await Book.findAll({
      attributes: [[sequelize.fn("DISTINCT", sequelize.col("category")), "category"]],
      where: { category: { [Op.ne]: null } },
      raw: true
    });
    res.render("books", {
      title: "Library Catalog",
      books,
      categories: categories.map((entry) => entry.category).filter(Boolean),
      q,
      category
    });
  } catch (error) {
    console.error("Could not render the catalog:", error);
    res.status(500).send("Could not load the catalog. Please try again.");
  }
};

const optionalText = (value) => {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text || null;
};

const optionalYear = (value) => {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const year = Number.parseInt(value, 10);
  return Number.isInteger(year) && year >= 1 && year <= 9999 ? year : null;
};

const coverImageFromRequest = (req, existing = null) => {
  if (req.file) return uploadedCoverPath(req.file);
  if (req.body && Object.prototype.hasOwnProperty.call(req.body, "coverImage")) {
    return optionalText(req.body.coverImage);
  }
  return existing;
};

// Attach live circulation information so the member details view can show an
// availability badge and the expected return date without extra API calls.
const withAvailability = async (records) => {
  const plain = records.map((record) => record.get({ plain: true }));
  const ids = plain.map((book) => book.id).filter(Boolean);
  if (ids.length === 0) return plain;

  const [activeLoans, pendingRequests] = await Promise.all([
    Borrowing.findAll({
      where: {
        bookId: { [Op.in]: ids },
        status: { [Op.in]: statusQueryVariants(ACTIVE_STATUSES) }
      },
      attributes: ["bookId", "dueDate"],
      raw: true
    }),
    Borrowing.findAll({
      where: {
        bookId: { [Op.in]: ids },
        status: { [Op.in]: statusQueryVariants(REVIEW_STATUSES) }
      },
      attributes: ["bookId"],
      raw: true
    })
  ]);

  const dueDates = new Map();
  for (const loan of activeLoans) {
    if (!loan.dueDate) continue;
    const current = dueDates.get(loan.bookId);
    if (!current || String(loan.dueDate) < String(current)) {
      dueDates.set(loan.bookId, loan.dueDate);
    }
  }

  const pendingCounts = new Map();
  for (const request of pendingRequests) {
    pendingCounts.set(request.bookId, (pendingCounts.get(request.bookId) || 0) + 1);
  }

  return plain.map((book) => {
    const activeLoanCount = activeLoans.filter((loan) => loan.bookId === book.id).length;
    const pendingRequestCount = pendingCounts.get(book.id) || 0;
    const nextDueDate = dueDates.get(book.id) || null;
    let availabilityStatus = "unavailable";
    if (Number(book.availableCopies) > 0) availabilityStatus = "available";
    else if (pendingRequestCount > 0) availabilityStatus = "reserved";
    else if (activeLoanCount > 0) availabilityStatus = "borrowed";

    return {
      ...book,
      activeLoanCount,
      pendingRequestCount,
      nextDueDate,
      availabilityStatus
    };
  });
};

export const listBooks = async (req, res) => {
  try {
    const books = await Book.findAll({ order: [["title", "ASC"]] });
    res.json(await withAvailability(books));
  } catch (error) {
    console.error("Could not load books:", error);
    res.status(500).json({ error: "Could not load the book catalog." });
  }
};

export const createBook = async (req, res) => {
  const title = String(req.body.title || "").trim();
  const author = String(req.body.author || "").trim();
  const isbn = String(req.body.isbn || "").trim();
  const category = String(req.body.category || "").trim();
  const shelf = String(req.body.shelf || "").trim();
  const publisher = optionalText(req.body.publisher);
  const publicationYear = optionalYear(req.body.publicationYear);
  const description = optionalText(req.body.description);
  const coverImage = coverImageFromRequest(req);
  const quantity = Number.parseInt(req.body.quantity, 10);
  if (!title || !author || !isbn || !category || !shelf || !Number.isInteger(quantity) || quantity < 1) {
    return res.status(400).json({ error: "Complete all book fields and enter at least one copy." });
  }

  try {
    const book = await Book.create({
      title, author, isbn, category, shelf,
      publisher, publicationYear, description, coverImage,
      totalCopies: quantity,
      availableCopies: quantity,
      borrowCount: 0,
      status: "available"
    });
    res.status(201).json(book);
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({ error: "A book with that ISBN already exists." });
    }
    console.error("Could not add book:", error);
    res.status(500).json({ error: "Could not save this book." });
  }
};

export const updateBook = async (req, res) => {
  const quantity = Number.parseInt(req.body.quantity, 10);
  if (!Number.isInteger(quantity) || quantity < 1) {
    return res.status(400).json({ error: "Enter at least one copy." });
  }
  try {
    const book = await Book.findByPk(req.params.id);
    if (!book) return res.status(404).json({ error: "Book not found." });
    const checkedOut = book.totalCopies - book.availableCopies;
    if (quantity < checkedOut) {
      return res.status(409).json({ error: "Total copies cannot be less than the number currently borrowed." });
    }
    const title = String(req.body.title || "").trim();
    const author = String(req.body.author || "").trim();
    const isbn = String(req.body.isbn || "").trim();
    const category = String(req.body.category || "").trim();
    const shelf = String(req.body.shelf || "").trim();
    if (!title || !author || !isbn || !category || !shelf) {
      return res.status(400).json({ error: "Complete all book fields." });
    }
    const hasPublisher = Object.prototype.hasOwnProperty.call(req.body, "publisher");
    const hasYear = Object.prototype.hasOwnProperty.call(req.body, "publicationYear");
    const hasDescription = Object.prototype.hasOwnProperty.call(req.body, "description");
    const availableCopies = quantity - checkedOut;
    book.set({
      title, author, isbn, category, shelf,
      publisher: hasPublisher ? optionalText(req.body.publisher) : book.publisher,
      publicationYear: hasYear ? optionalYear(req.body.publicationYear) : book.publicationYear,
      description: hasDescription ? optionalText(req.body.description) : book.description,
      coverImage: coverImageFromRequest(req, book.coverImage),
      totalCopies: quantity,
      availableCopies,
      status: availableCopies > 0 ? "available" : "unavailable"
    });
    await book.save();
    res.json(book);
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({ error: "A book with that ISBN already exists." });
    }
    console.error("Could not update book:", error);
    res.status(500).json({ error: "Could not update this book." });
  }
};

export const deleteBook = async (req, res) => {
  try {
    const book = await Book.findByPk(req.params.id);
    if (!book) return res.status(404).json({ error: "Book not found." });
    const borrowingHistory = await Borrowing.count({ where: { bookId: book.id } });
    if (borrowingHistory) {
      return res.status(409).json({ error: "This book has borrowing history and cannot be removed." });
    }
    await book.destroy();
    res.json({ success: true });
  } catch (error) {
    console.error("Could not delete book:", error);
    res.status(500).json({ error: "Could not remove this book." });
  }
};

// Borrow Logs read every record in the shared borrowings table. Keeping the
// canonical status lets the dashboard account for requests and loans separately.
export const listMyLoans = async (req, res) => {
  try {
    const records = await Borrowing.findAll({
      include: [
        { model: Book, as: "book", attributes: ["id", "title", "author", "isbn", "category", "shelf", "coverImage"] },
        { model: User, as: "user", attributes: ["id", "name", "email"] }
      ],
      order: [["createdAt", "DESC"]]
    });

    const loans = records.map((record) => {
      const row = record.get({ plain: true });
      const status = normalizeBorrowingStatus(row.status);
      return {
        ...row,
        Book: row.book || null,
        User: row.user || null,
        returnedAt: row.returnDate,
        status,
        rawStatus: status,
        statusLabel: statusLabel(status),
        isActiveLoan: isActiveStatus(status)
      };
    });
    res.json(loans);
  } catch (error) {
    console.error("Could not load loans:", error);
    res.status(500).json({ error: "Could not load borrowing history." });
  }
};

export const returnLoan = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const borrowing = await Borrowing.findByPk(req.params.id, {
      include: [{ model: Book, as: "book" }],
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    if (!borrowing) {
      await transaction.rollback();
      return res.status(404).json({ error: "Loan not found." });
    }
    if (!isActiveStatus(borrowing.status)) {
      await transaction.rollback();
      return res.status(409).json({ error: "Only an active loan can be returned." });
    }

    borrowing.status = "returned";
    borrowing.returnDate = new Date().toISOString().slice(0, 10);
    await borrowing.save({ transaction });

    const book = borrowing.book;
    if (book) {
      book.availableCopies = Math.min(book.totalCopies, book.availableCopies + 1);
      book.status = book.availableCopies > 0 ? "available" : "unavailable";
      await book.save({ transaction });
    }
    await transaction.commit();
    res.json({ success: true, loan: borrowing });
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    console.error("Could not process return:", error);
    res.status(500).json({ error: "Could not process this return." });
  }
};
