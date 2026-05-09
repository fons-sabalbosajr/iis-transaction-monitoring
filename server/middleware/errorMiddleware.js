export const notFound = (req, res) => {
  res.status(404).json({ message: `Route not found: ${req.originalUrl}` });
};

export const errorHandler = (error, req, res, next) => {
  const statusCode = error.status || error.statusCode || (res.statusCode && res.statusCode !== 200 ? res.statusCode : 500);
  const message = error.type === 'entity.too.large'
    ? 'Uploaded data is too large. Please reduce the file size or split the import.'
    : error.message;

  console.error(error);

  res.status(statusCode).json({
    message: statusCode === 500 ? 'Internal server error.' : message
  });
};
