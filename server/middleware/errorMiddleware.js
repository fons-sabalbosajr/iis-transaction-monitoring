export const notFound = (req, res) => {
  res.status(404).json({ message: `Route not found: ${req.originalUrl}` });
};

export const errorHandler = (error, req, res, next) => {
  const statusCode = res.statusCode && res.statusCode !== 200 ? res.statusCode : 500;

  console.error(error);

  res.status(statusCode).json({
    message: statusCode === 500 ? 'Internal server error.' : error.message
  });
};
