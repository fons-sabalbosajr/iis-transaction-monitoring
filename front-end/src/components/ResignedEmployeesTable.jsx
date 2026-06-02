import { DownloadOutlined, SearchOutlined, UserDeleteOutlined } from '@ant-design/icons';
import { Avatar, Badge, Button, Card, Empty, Input, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState } from 'react';

const escapeCsv = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
const downloadCsv = (rows, filename) => {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const csvContent = [headers.map(escapeCsv).join(','), ...rows.map((row) => headers.map((h) => escapeCsv(row[h])).join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

const { Text, Title } = Typography;

const initialsFromName = (name = '') => String(name)
  .split(/\s+/)
  .filter(Boolean)
  .slice(0, 2)
  .map((part) => part[0]?.toUpperCase())
  .join('') || 'NA';

const colorFromName = (name = '') => {
  const colors = ['#1677ff', '#0891b2', '#10b981', '#f59e0b', '#e11d48', '#7c3aed', '#0f766e', '#db2777'];
  const score = [...String(name)].reduce((total, char) => total + char.charCodeAt(0), 0);
  return colors[score % colors.length];
};

const normalize = (value = '') => String(value).toLowerCase().trim();

export default function ResignedEmployeesTable({ rows = [], loading = false, onView, canViewDetails = false, extraColumns = [] }) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState([]);
  const [divisionFilter, setDivisionFilter] = useState([]);

  const resignedRows = useMemo(
    () => rows.filter((employee) => normalize(employee.status) === 'resigned'),
    [rows]
  );

  const employeeTypes = useMemo(
    () => [...new Set(resignedRows.map((employee) => employee.employeeType).filter(Boolean))].sort(),
    [resignedRows]
  );

  const divisions = useMemo(
    () => [...new Set(resignedRows.map((employee) => employee.division).filter(Boolean))].sort(),
    [resignedRows]
  );

  const filteredRows = useMemo(() => {
    const query = normalize(search);
    return resignedRows.filter((employee) => {
      if (query) {
        const haystack = normalize([
          employee.embId,
          employee.hrpmsId,
          employee.name,
          employee.employeeType,
          employee.division,
          employee.section
        ].filter(Boolean).join(' '));
        if (!haystack.includes(query)) return false;
      }
      if (typeFilter.length && !typeFilter.includes(employee.employeeType)) return false;
      if (divisionFilter.length && !divisionFilter.includes(employee.division)) return false;
      return true;
    });
  }, [divisionFilter, resignedRows, search, typeFilter]);

  const columns = [
    {
      title: 'Employee',
      key: 'employee',
      fixed: 'left',
      width: 260,
      sorter: (left, right) => (left.name || '').localeCompare(right.name || ''),
      render: (_, employee) => (
        <Space size={8} align="start">
          <Avatar size={32} style={{ background: colorFromName(employee.name), flexShrink: 0 }}>
            {initialsFromName(employee.name)}
          </Avatar>
          <div style={{ minWidth: 0 }}>
            <Text strong style={{ fontSize: 12, display: 'block', lineHeight: 1.3 }}>{employee.name || 'Unnamed employee'}</Text>
            <Space size={4} wrap>
              <Text code style={{ fontSize: 10 }}>{employee.embId || employee.hrpmsId || 'No ID'}</Text>
              <Tag color="red" style={{ fontSize: 10, margin: 0 }}>Resigned</Tag>
            </Space>
          </div>
        </Space>
      )
    },
    {
      title: 'Employee Type',
      dataIndex: 'employeeType',
      key: 'employeeType',
      width: 130,
      render: (value) => value ? <Tag color={value === 'COS' ? 'orange' : 'blue'} style={{ fontSize: 11 }}>{value}</Tag> : <Text type="secondary">-</Text>
    },
    {
      title: 'Division',
      dataIndex: 'division',
      key: 'division',
      sorter: (left, right) => (left.division || '').localeCompare(right.division || ''),
      render: (value) => <Text style={{ fontSize: 12 }}>{value || 'Unassigned'}</Text>
    },
    {
      title: 'Section',
      dataIndex: 'section',
      key: 'section',
      responsive: ['md'],
      render: (value) => <Text style={{ fontSize: 12 }}>{value || '-'}</Text>
    },
    {
      title: 'Last Synced',
      dataIndex: 'hrpmsSyncedAt',
      key: 'hrpmsSyncedAt',
      width: 160,
      responsive: ['lg'],
      sorter: (left, right) => new Date(left.hrpmsSyncedAt || 0) - new Date(right.hrpmsSyncedAt || 0),
      render: (value) => value ? <Text style={{ fontSize: 11 }}>{new Date(value).toLocaleString()}</Text> : <Text type="secondary">-</Text>
    },
    ...extraColumns,
    canViewDetails && {
      title: '',
      key: 'actions',
      fixed: 'right',
      width: 64,
      align: 'center',
      render: (_, employee) => (
        <Tooltip title="View HRPMS record">
          <Button size="small" icon={<UserDeleteOutlined />} onClick={() => onView?.(employee)} aria-label="View resigned employee HRPMS record" />
        </Tooltip>
      )
    }
  ].filter(Boolean);

  return (
    <Card size="small" className="resigned-employees-card">
      <div className="resigned-employees-toolbar">
        <Space size={8} wrap>
          <Badge count={resignedRows.length} overflowCount={9999} style={{ backgroundColor: '#ff4d4f' }} />
          <Text strong>Resigned employees from HRPMS</Text>
        </Space>
        <Space wrap>
          <Input
            size="small"
            prefix={<SearchOutlined />}
            placeholder="Search name, ID, division, section"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            allowClear
            style={{ width: 260 }}
          />
          <Select
            size="small"
            mode="multiple"
            allowClear
            placeholder="Employee Type"
            value={typeFilter}
            onChange={setTypeFilter}
            style={{ minWidth: 150 }}
            options={employeeTypes.map((type) => ({ value: type, label: type }))}
          />
          <Select
            size="small"
            mode="multiple"
            allowClear
            placeholder="Division"
            value={divisionFilter}
            onChange={setDivisionFilter}
            style={{ minWidth: 190 }}
            options={divisions.map((division) => ({ value: division, label: division }))}
          />
          <Button size="small" onClick={() => { setSearch(''); setTypeFilter([]); setDivisionFilter([]); }}>
            Clear
          </Button>
          <Button
            size="small"
            icon={<DownloadOutlined />}
            disabled={filteredRows.length === 0}
            onClick={() => downloadCsv(
              filteredRows.map((employee) => ({
                Name: employee.name || '',
                'Employee Type': employee.employeeType || '',
                Division: employee.division || '',
                Section: employee.section || '',
                // _summary comes from IISTransactionsPage; _mon comes from TableManagerPage (Monitoring)
                'Pending IIS': employee._summary?.pendingCount ?? employee._mon?.latestPendingCount ?? '',
                'Avg. Days (Last Acted)': employee._summary?.avgDays ?? employee._mon?.averageDaysFromLastActed ?? '',
              })),
              'resigned-employees.csv'
            )}
          >
            Export CSV
          </Button>
        </Space>
      </div>
      <Table
        className="resigned-employees-table iis-accounts-table"
        dataSource={filteredRows}
        columns={columns}
        rowKey={(employee) => employee._id || employee.hrpmsId || employee.embId || employee.name}
        size="small"
        loading={loading}
        scroll={{ x: extraColumns.length > 0 ? 1100 : 900 }}
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <div>
                  <Title level={5} style={{ margin: '0 0 4px', fontSize: 14 }}>No resigned employees found</Title>
                  <Text type="secondary" style={{ fontSize: 12 }}>Refresh HRPMS employee records to update this list.</Text>
                </div>
              }
            />
          )
        }}
        pagination={{
          pageSize: 20,
          showSizeChanger: true,
          pageSizeOptions: ['10', '20', '50', '100', '200'],
          showTotal: (total, range) => `${range[0]}-${range[1]} of ${total} resigned employee${total === 1 ? '' : 's'}`
        }}
      />
    </Card>
  );
}
