import { Card, Col, Row, Skeleton } from 'antd';

export default function SkeletonPage() {
  return (
    <div className="page-container">
      <Skeleton active paragraph={{ rows: 1 }} style={{ marginBottom: 16 }} />
      <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
        {[1, 2, 3, 4].map((i) => (
          <Col xs={12} sm={6} key={i}>
            <Card size="small">
              <Skeleton active paragraph={{ rows: 2 }} />
            </Card>
          </Col>
        ))}
      </Row>
      <Card>
        <Skeleton active paragraph={{ rows: 8 }} />
      </Card>
    </div>
  );
}
